import {
  mailSimilarityKey,
  runMailChecks,
  buildIntroMail,
} from "@coldfire/core";
import { AiProviderError, isRetryableAiError } from "@coldfire/ai";

// AI draft processor. One job = one mail draft for one contact.
// Rules:
// - Uses the sender profile and contact data only.
// - Checks every draft with core rules. One repair pass on failure.
// - Still bad after repair: save as NEEDS_REVIEW with short issue codes.
// - Writer error after one retry: save a template draft as NEEDS_REVIEW.
// - Never overwrites a message that is already approved or queued.
// - No prompt text, mail body or API key in logs.

export function aiMessageKey(campaignId, contactId) {
  return `ai:${campaignId}:${contactId}`;
}

function log(logger, level, event, data = {}) {
  logger({ ts: new Date().toISOString(), level, event, ...data });
}

function issueCodes(issues) {
  return [...new Set(issues.map((issue) => issue.code))].slice(0, 6);
}

function safeErrorCode(error) {
  const status = Number(error?.status) || 0;
  if (error instanceof AiProviderError && status > 0) return `AI_ERROR_${status}`;
  return "AI_ERROR";
}

export function createGenerateProcessor({
  prisma,
  writer,
  logger = () => {},
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  retryDelayMs = 200,
} = {}) {
  async function writeWithRetry(input) {
    let lastError = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const mail = await writer.write(input);
        return { mail, error: null, attempts: attempt };
      } catch (error) {
        lastError = error;
        if (attempt === 1 && isRetryableAiError(error)) {
          await sleep(retryDelayMs);
          continue;
        }
        break;
      }
    }
    return { mail: null, error: lastError, attempts: 2 };
  }

  async function processGenerateJob(job) {
    const campaignId = job?.data?.campaignId;
    const contactId = job?.data?.contactId;
    const messageId = job?.data?.messageId ?? null;
    if (!campaignId || !contactId) {
      return { action: "skipped", reason: "NO_CONTACT" };
    }

    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: {
        id: true,
        userId: true,
        name: true,
        status: true,
        user: { select: { senderProfile: true } },
      },
    });
    if (!campaign) return { action: "skipped", reason: "CAMPAIGN_NOT_FOUND" };
    if (["PAUSED", "STOPPED"].includes(campaign.status)) {
      return { action: "skipped", reason: `CAMPAIGN_${campaign.status}` };
    }
    const profile = campaign.user.senderProfile;
    if (!profile) return { action: "skipped", reason: "PROFILE_MISSING" };

    const contact = await prisma.contact.findFirst({
      where: { id: contactId, campaignId },
      select: { id: true, email: true, name: true, company: true },
    });
    if (!contact) return { action: "skipped", reason: "CONTACT_NOT_FOUND" };

    const suppressed = await prisma.suppressionEntry.findUnique({
      where: { userId_email: { userId: campaign.userId, email: contact.email } },
      select: { id: true },
    });
    if (suppressed) return { action: "skipped", reason: "SUPPRESSED" };

    let existing = null;
    if (messageId) {
      existing = await prisma.message.findFirst({
        where: { id: messageId, campaignId, contactId: contact.id },
        select: { id: true, status: true },
      });
      if (!existing) return { action: "skipped", reason: "MESSAGE_NOT_FOUND" };
      if (!["DRAFT", "NEEDS_REVIEW"].includes(existing.status)) {
        return { action: "skipped", reason: `STATUS_${existing.status}` };
      }
    } else {
      existing = await prisma.message.findFirst({
        where: { campaignId, contactId: contact.id },
        select: { id: true, status: true },
      });
      if (existing) return { action: "skipped", reason: "ALREADY_GENERATED" };
    }

    // Similarity guard against other mail already in this campaign.
    const others = await prisma.message.findMany({
      where: {
        campaignId,
        ...(existing ? { id: { not: existing.id } } : {}),
        body: { not: "" },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { body: true, contact: { select: { name: true, company: true } } },
    });
    const existingKeys = others.map((row) =>
      mailSimilarityKey({ body: row.body, contact: row.contact }),
    );

    const input = { profile, contact, campaign: { name: campaign.name } };
    let { mail, error } = await writeWithRetry(input);
    let repairUsed = false;

    if (mail) {
      let verdict = runMailChecks({ mail, ...input, existingKeys });
      if (!verdict.ok) {
        repairUsed = true;
        const repaired = await writeWithRetry({ ...input, issues: verdict.issues });
        if (repaired.mail) {
          mail = repaired.mail;
          verdict = runMailChecks({ mail, ...input, existingKeys });
        } else {
          error = repaired.error;
          mail = null;
        }
      }

      if (mail) {
        const needsReview = !verdict.ok;
        const codes = needsReview ? issueCodes(verdict.issues) : [];
        const data = {
          subject: String(mail.subject ?? "").trim().slice(0, 200),
          body: String(mail.body ?? "").trim().slice(0, 5000),
          status: needsReview ? "NEEDS_REVIEW" : "DRAFT",
          lastError: needsReview ? codes.join(",").slice(0, 120) : null,
        };

        let saved = null;
        if (existing) {
          saved = await prisma.message.update({
            where: { id: existing.id },
            data,
            select: { id: true },
          });
        } else {
          try {
            saved = await prisma.message.create({
              data: {
                ...data,
                campaignId,
                contactId: contact.id,
                userId: campaign.userId,
                idempotencyKey: aiMessageKey(campaignId, contact.id),
              },
              select: { id: true },
            });
          } catch (createError) {
            if (createError?.code === "P2002") {
              return { action: "skipped", reason: "ALREADY_GENERATED" };
            }
            throw createError;
          }
        }

        await prisma.event.create({
          data: {
            messageId: saved.id,
            type: needsReview ? "CHECK_FAILED" : "GENERATED",
            meta: {
              provider: writer.name,
              repair: repairUsed,
              ...(needsReview ? { codes } : {}),
            },
          },
        });

        log(logger, needsReview ? "warn" : "info", needsReview ? "draft_needs_review" : "draft_created", {
          messageId: saved.id,
          campaignId,
          provider: writer.name,
          repair: repairUsed,
          codes: needsReview ? codes : undefined,
        });

        return {
          action: needsReview ? "needs_review" : "drafted",
          messageId: saved.id,
          provider: writer.name,
          repair: repairUsed,
          ...(needsReview ? { codes } : {}),
        };
      }
    }

    // Writer failed after a retry: keep a usable draft marked for review.
    const errorCode = safeErrorCode(error);
    let saved = null;
    if (existing) {
      saved = await prisma.message.update({
        where: { id: existing.id },
        data: { status: "NEEDS_REVIEW", lastError: errorCode },
        select: { id: true },
      });
    } else {
      const fallback = buildIntroMail({ profile, contact });
      try {
        saved = await prisma.message.create({
          data: {
            campaignId,
            contactId: contact.id,
            userId: campaign.userId,
            subject: fallback.subject.slice(0, 200),
            body: fallback.text.slice(0, 5000),
            status: "NEEDS_REVIEW",
            lastError: errorCode,
            idempotencyKey: aiMessageKey(campaignId, contact.id),
          },
          select: { id: true },
        });
      } catch (createError) {
        if (createError?.code === "P2002") {
          return { action: "skipped", reason: "ALREADY_GENERATED" };
        }
        throw createError;
      }
    }

    await prisma.event.create({
      data: {
        messageId: saved.id,
        type: "CHECK_FAILED",
        meta: { provider: writer.name, error: errorCode },
      },
    });
    log(logger, "warn", "draft_ai_error", {
      messageId: saved.id,
      campaignId,
      provider: writer.name,
      error: errorCode,
    });
    return { action: "needs_review", messageId: saved.id, reason: errorCode };
  }

  return { processGenerateJob };
}
