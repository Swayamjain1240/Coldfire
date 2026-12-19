import {
  SEND_GATE_REASONS,
  SEND_MAX_ATTEMPTS,
  computeSendGate,
  createCampaignHealthChecker,
  followUpDelayMs,
  randomGapMs,
  recipientDomain,
  utcDatePart,
  utcHourPart,
  warmupDayNumber,
} from "@coldfire/core";
import { isRetryableMailError, prepareMail } from "@coldfire/mailer";

// Send processor. One job = one queued message.
// Rules:
// - Atomic claim QUEUED -> SENDING: only one worker can send a message.
// - Suppression check before any send.
// - Safety gate in Redis: daily cap, warm-up cap, hourly cap, domain gap, random gap.
// - Test mode rewrites the recipient to TEST_INBOX before the provider call.
// - Soft provider errors go back to the queue with backoff; hard errors mark FAILED.
// - Bounce over 2% or complaint over 0.1% pauses the campaign.

export function redisKeys(campaignId, userId, domain, nowMs) {
  return {
    day: `rl:day:${campaignId}:${utcDatePart(nowMs)}`,
    hour: `rl:mailbox:${userId}:${utcHourPart(nowMs)}`,
    domain: `rl:domain:${domain}`,
    gap: `rl:gap:${campaignId}`,
  };
}

function log(logger, level, event, data = {}) {
  logger({ ts: new Date().toISOString(), level, event, ...data });
}

// Short error text for lastError. No provider body, no keys.
function safeError(error) {
  const status = Number(error?.status) || 0;
  const name = error?.name === "MailProviderError" ? "MailProviderError" : "MailError";
  return status ? `${name} (${status})` : name;
}

export { createCampaignHealthChecker };

export function createSendProcessor({
  prisma,
  redis,
  mailer,
  env,
  now = () => Date.now(),
  rng = Math.random,
  logger = () => {},
  enqueueFollowUp = null,
} = {}) {
  const checkCampaignHealth = createCampaignHealthChecker({
    prisma,
    logger: (entry) =>
      logger({
        ts: entry.ts,
        level: entry.level,
        event: entry.event,
        campaignId: entry.campaignId,
        reason: entry.reason,
        sent: entry.sent,
        bounced: entry.bounced,
        complained: entry.complained,
      }),
  });

  async function addEvent(messageId, type, meta) {
    await prisma.event.create({
      data: { messageId, type, meta: meta ?? undefined },
    });
  }

  async function processSendJob(job) {
    const messageId = job?.data?.messageId;
    if (!messageId) return { action: "skipped", reason: "NO_MESSAGE_ID" };

    const nowMs = now();

    const message = await prisma.message.findUnique({
      where: { id: messageId },
      include: {
        campaign: true,
        contact: true,
        user: { include: { senderProfile: true } },
      },
    });
    if (!message) return { action: "skipped", reason: "MESSAGE_NOT_FOUND" };
    if (message.status !== "QUEUED") {
      return { action: "skipped", reason: `STATUS_${message.status}` };
    }

    const campaign = message.campaign;
    if (!["SENDING", "SCHEDULED"].includes(campaign.status)) {
      return { action: "paused", reason: `CAMPAIGN_${campaign.status}` };
    }

    const profile = message.user.senderProfile;
    if (!profile) {
      await prisma.message.update({
        where: { id: message.id },
        data: { status: "FAILED", lastError: "Sender profile is missing." },
      });
      await addEvent(message.id, "FAILED", { reason: "PROFILE_MISSING" });
      return { action: "failed", reason: "PROFILE_MISSING" };
    }

    const contactEmail = String(message.contact.email ?? "").trim().toLowerCase();
    const [suppressed, doNotContact] = await Promise.all([
      prisma.suppressionEntry.findUnique({
        where: {
          userId_email: { userId: message.userId, email: message.contact.email },
        },
        select: { id: true },
      }),
      // Global do-not-contact list (account delete and removals). Never mail these addresses.
      prisma.doNotContact.findUnique({
        where: { email: contactEmail },
        select: { id: true },
      }),
    ]);
    if (suppressed) {
      await prisma.message.update({
        where: { id: message.id },
        data: { status: "STOPPED", lastError: "Suppressed address." },
      });
      await addEvent(message.id, "STOPPED", { reason: "SUPPRESSED" });
      return { action: "stopped", reason: "SUPPRESSED" };
    }

    if (doNotContact) {
      await prisma.message.update({
        where: { id: message.id },
        data: { status: "STOPPED", lastError: "Do-not-contact address." },
      });
      await addEvent(message.id, "STOPPED", { reason: "DO_NOT_CONTACT" });
      return { action: "stopped", reason: "DO_NOT_CONTACT" };
    }

    // Warm-up ramp: day 1 is 10/day, then +10/day up to the campaign daily limit.
    // The cap holds at 10 when bounce rate is over 2% (the campaign also auto-pauses).
    let warmupDay = 1;
    let bounceRate = 0;
    if (campaign.warmup) {
      warmupDay = warmupDayNumber(campaign.warmupStartedAt, nowMs);
      if (campaign.warmupStartedAt) {
        const [sentCount, bouncedCount] = await Promise.all([
          prisma.message.count({
            where: {
              campaignId: campaign.id,
              status: { in: ["SENT", "DELIVERED", "OPENED", "REPLIED", "BOUNCED"] },
            },
          }),
          prisma.message.count({ where: { campaignId: campaign.id, status: "BOUNCED" } }),
        ]);
        bounceRate = sentCount > 0 ? bouncedCount / sentCount : 0;
      }
    }

    const domain = recipientDomain(message.contact.email);
    const keys = redisKeys(campaign.id, message.userId, domain, nowMs);
    const [dailyRaw, hourlyRaw, domainTtl, gapRaw] = await Promise.all([
      redis.get(keys.day),
      redis.get(keys.hour),
      domain ? redis.pttl(keys.domain) : Promise.resolve(-2),
      redis.get(keys.gap),
    ]);

    const gate = computeSendGate({
      campaign,
      now: nowMs,
      dailyCount: Number(dailyRaw) || 0,
      hourlyCount: Number(hourlyRaw) || 0,
      domainAvailableInMs: domainTtl > 0 ? domainTtl : 0,
      nextSendAtMs: Number(gapRaw) || 0,
      warmupDay: campaign.warmup ? warmupDay : null,
      bounceRate,
    });

    if (!gate.allowed) {
      log(logger, "info", "send_delayed", {
        messageId: message.id,
        campaignId: campaign.id,
        reason: gate.reason,
        delayMs: gate.delayMs,
        ...(campaign.warmup ? { warmupDay } : {}),
      });
      return { action: "delayed", reason: gate.reason, delayMs: gate.delayMs };
    }

    // Atomic claim: only one worker can move this message to SENDING.
    const claim = await prisma.message.updateMany({
      where: { id: message.id, status: "QUEUED" },
      data: { status: "SENDING", attempts: { increment: 1 } },
    });
    if (claim.count === 0) {
      return { action: "skipped", reason: "ALREADY_CLAIMED" };
    }

    const attempt = message.attempts + 1;
    await addEvent(message.id, "SENDING", { attempt });

    // One mail per recipient domain per campaign gap.
    if (domain) {
      const lockMs = Math.max(1, Number(campaign.perDomainGapSeconds) || 60) * 1000;
      const locked = await redis.set(keys.domain, "1", "PX", lockMs, "NX");
      if (locked !== "OK") {
        const ttl = await redis.pttl(keys.domain);
        await prisma.message.update({
          where: { id: message.id },
          data: { status: "QUEUED" },
        });
        return {
          action: "delayed",
          reason: SEND_GATE_REASONS.DOMAIN_GAP,
          delayMs: Math.max(1000, ttl > 0 ? ttl : lockMs),
        };
      }
    }

    // Reserve daily and hourly counters before the provider call.
    // A failed attempt still counts, which keeps the caps conservative.
    await redis.incr(keys.day);
    await redis.expire(keys.day, 48 * 3600);
    await redis.incr(keys.hour);
    await redis.expire(keys.hour, 2 * 3600);

    const prepared = prepareMail(
      {
        from: env.mailFrom,
        to: message.contact.email,
        subject: message.subject,
        text: message.body,
      },
      { testMode: env.testMode, testInbox: env.testInbox },
    );

    let result;
    try {
      result = await mailer.send(prepared, { idempotencyKey: message.idempotencyKey });
    } catch (error) {
      const retryable = isRetryableMailError(error);
      const lastError = safeError(error);

      if (retryable && attempt < SEND_MAX_ATTEMPTS) {
        await prisma.message.update({
          where: { id: message.id },
          data: { status: "QUEUED", lastError },
        });
        await addEvent(message.id, "FAILED", {
          attempt,
          retryable: true,
          error: lastError,
        });
        log(logger, "warn", "send_retry", {
          messageId: message.id,
          attempt,
          error: lastError,
        });
        return { action: "retry", reason: "PROVIDER_ERROR", attempt };
      }

      await prisma.message.update({
        where: { id: message.id },
        data: { status: "FAILED", lastError },
      });
      await addEvent(message.id, "FAILED", {
        attempt,
        retryable,
        error: lastError,
      });
      log(logger, "error", "send_failed", {
        messageId: message.id,
        attempt,
        error: lastError,
      });
      return { action: "failed", reason: "PROVIDER_ERROR", attempt };
    }

    const sentAt = new Date(nowMs);
    const delayMs = followUpDelayMs();
    const followUpDueAt = message.isFollowUp ? null : new Date(nowMs + delayMs);
    await prisma.$transaction([
      prisma.message.update({
        where: { id: message.id },
        data: {
          status: "SENT",
          sentAt,
          providerMessageId: result.id ?? null,
          lastError: null,
          ...(followUpDueAt ? { followUpDueAt } : {}),
        },
      }),
      prisma.event.create({
        data: {
          messageId: message.id,
          type: "SENT",
          meta: {
            provider: result.provider ?? "unknown",
            testMode: prepared.redirected,
          },
        },
      }),
      // Warm-up day 1 starts at the first sent mail of the campaign.
      ...(campaign.warmup && !campaign.warmupStartedAt
        ? [
            prisma.campaign.updateMany({
              where: { id: campaign.id, warmupStartedAt: null },
              data: { warmupStartedAt: sentAt },
            }),
          ]
        : []),
    ]);

    // Random gap before the next mail in this campaign.
    const gapMs = randomGapMs(campaign, rng);
    await redis.set(keys.gap, String(nowMs + gapMs), "PX", gapMs + 60 * 1000);

    log(logger, "info", "send_ok", {
      messageId: message.id,
      campaignId: campaign.id,
      provider: result.provider ?? "unknown",
      testMode: prepared.redirected,
    });

    // One delayed follow-up check per sent mail. A follow-up mail never schedules another.
    if (followUpDueAt && enqueueFollowUp) {
      try {
        await enqueueFollowUp(message.id, delayMs);
      } catch (error) {
        log(logger, "error", "followup_enqueue_failed", {
          messageId: message.id,
          error: error?.name ?? "Error",
        });
      }
    }

    const health = await checkCampaignHealth(campaign.id);
    if (!health.paused) {
      const remaining = await prisma.message.count({
        where: { campaignId: campaign.id, status: "QUEUED" },
      });
      if (remaining === 0) {
        await prisma.campaign.updateMany({
          where: { id: campaign.id, status: "SENDING" },
          data: { status: "COMPLETED" },
        });
      }
    }

    return {
      action: "sent",
      messageId: message.id,
      providerId: result.id ?? null,
      testMode: prepared.redirected,
      paused: health.paused,
    };
  }

  return { processSendJob, checkCampaignHealth };
}
