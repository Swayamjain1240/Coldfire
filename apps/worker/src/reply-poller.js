import crypto from "node:crypto";
import {
  REPLY_TEXT_MAX,
  classifyReply,
  detectOptOut,
  normalizeEmail,
  replyFromAddress,
} from "@coldfire/core";

// Reply poller and processor.
// - Reads recent messages from an injected IMAP client (or the real adapter).
// - Matches the From address to a contact of a message that was really sent.
// - Ignores unknown senders and our own address.
// - Stores one Reply row per IMAP message (externalKey unique), classifies it,
//   marks a human reply REPLIED and cancels pending follow-ups.
// - AUTO_REPLY does not stop follow-ups. Opt-out or NO adds a suppression entry.
// - No reply body or email address in logs.

function log(logger, level, event, data = {}) {
  logger({ ts: new Date().toISOString(), level, event, ...data });
}

// Stable key for dedupe across polls. Prefer IMAP uid + uidValidity.
export function replyExternalKey({
  mailbox = "",
  uid,
  uidValidity = 0,
  from = "",
  subject = "",
  receivedAt = "",
} = {}) {
  const hasUid = uid !== undefined && uid !== null && String(uid).trim() !== "";
  const basis = hasUid
    ? `${mailbox}|${uidValidity}|${uid}`
    : `${mailbox}|${normalizeEmail(from)}|${String(subject ?? "").slice(0, 200)}|${new Date(receivedAt).toISOString()}`;
  return `imap:${crypto.createHash("sha256").update(basis).digest("hex").slice(0, 32)}`;
}

function safeDate(value, fallback) {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

export function createReplyProcessor({
  prisma,
  audit = async () => {},
  logger = () => {},
  now = () => new Date(),
} = {}) {
  async function cancelPendingFollowUps({ message, reply }) {
    const pending = await prisma.message.findMany({
      where: {
        userId: message.userId,
        contactId: message.contactId,
        isFollowUp: true,
        status: { in: ["QUEUED", "APPROVED"] },
      },
      select: { id: true },
    });
    if (pending.length === 0) return 0;
    const ids = pending.map((row) => row.id);
    await prisma.message.updateMany({
      where: { id: { in: ids }, status: { in: ["QUEUED", "APPROVED"] } },
      data: { status: "STOPPED", lastError: "Reply received." },
    });
    for (const id of ids) {
      await prisma.event.create({
        data: { messageId: id, type: "STOPPED", meta: { reason: "REPLIED", replyId: reply.id } },
      });
    }
    return ids.length;
  }

  async function stopOtherMail({ message, fromEmail, reply }) {
    const contacts = await prisma.contact.findMany({
      where: { email: fromEmail, campaign: { userId: message.userId } },
      select: { id: true },
    });
    if (contacts.length === 0) return 0;
    const pending = await prisma.message.findMany({
      where: {
        userId: message.userId,
        contactId: { in: contacts.map((c) => c.id) },
        status: { in: ["APPROVED", "QUEUED"] },
      },
      select: { id: true },
    });
    if (pending.length === 0) return 0;
    const ids = pending.map((row) => row.id);
    await prisma.message.updateMany({
      where: { id: { in: ids }, status: { in: ["APPROVED", "QUEUED"] } },
      data: { status: "STOPPED", lastError: "Suppressed after reply." },
    });
    for (const id of ids) {
      await prisma.event.create({
        data: { messageId: id, type: "STOPPED", meta: { reason: "SUPPRESSED", replyId: reply.id } },
      });
    }
    return ids.length;
  }

  async function processIncomingReply({ ownerUserId, imapUser = "", reply } = {}) {
    const fromEmail = replyFromAddress(reply?.from);
    if (!ownerUserId || !fromEmail) {
      return { action: "skipped", reason: "NO_SENDER" };
    }
    if (fromEmail === normalizeEmail(imapUser)) {
      return { action: "skipped", reason: "SELF" };
    }

    const receivedAt = safeDate(reply?.receivedAt, now());
    const externalKey =
      reply?.externalKey ??
      replyExternalKey({
        mailbox: imapUser,
        uid: reply?.uid,
        uidValidity: reply?.uidValidity ?? 0,
        from: reply?.from,
        subject: reply?.subject,
        receivedAt,
      });

    const seen = await prisma.reply.findUnique({ where: { externalKey }, select: { id: true } });
    if (seen) return { action: "duplicate", replyId: seen.id };

    const message = await prisma.message.findFirst({
      where: {
        userId: ownerUserId,
        contact: { email: fromEmail },
        sentAt: { not: null },
        status: { in: ["SENT", "DELIVERED", "OPENED", "REPLIED"] },
      },
      orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        status: true,
        userId: true,
        campaignId: true,
        contactId: true,
        isFollowUp: true,
        followUpDueAt: true,
        followUpSentAt: true,
      },
    });
    if (!message) return { action: "skipped", reason: "UNKNOWN_SENDER" };

    const subject = String(reply?.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
    const text = String(reply?.text ?? "").trim().slice(0, REPLY_TEXT_MAX) || "(no text)";
    const label = classifyReply({ subject, text, headers: reply?.headers ?? null });
    const isAuto = label === "AUTO_REPLY";
    const isOptOut = !isAuto && detectOptOut(`${subject}\n${text}`);

    let created;
    try {
      created = await prisma.reply.create({
        data: {
          messageId: message.id,
          userId: message.userId,
          fromEmail,
          subject: subject || null,
          text,
          label,
          isOptOut,
          receivedAt,
          externalKey,
        },
        select: { id: true },
      });
    } catch (error) {
      if (error?.code === "P2002") {
        const existing = await prisma.reply.findUnique({ where: { externalKey }, select: { id: true } });
        return { action: "duplicate", replyId: existing?.id ?? null };
      }
      throw error;
    }

    let cancelledFollowUps = 0;
    if (isAuto) {
      await prisma.message.update({
        where: { id: message.id },
        data: { replyLabel: label, replyAt: receivedAt },
      });
      await prisma.event.create({
        data: {
          messageId: message.id,
          type: "REPLY_LABELED",
          meta: { label, autoReply: true, replyId: created.id },
        },
      });
      log(logger, "info", "reply_auto", { messageId: message.id, replyId: created.id, label });
      return {
        action: "labeled_auto_reply",
        replyId: created.id,
        messageId: message.id,
        label,
        isOptOut: false,
        suppressed: false,
        cancelledFollowUps: 0,
      };
    }

    await prisma.message.update({
      where: { id: message.id },
      data: { status: "REPLIED", replyLabel: label, replyAt: receivedAt, repliedAt: receivedAt },
    });
    await prisma.event.create({
      data: { messageId: message.id, type: "REPLIED", meta: { label, replyId: created.id } },
    });
    await prisma.event.create({
      data: {
        messageId: message.id,
        type: "REPLY_LABELED",
        meta: { label, autoReply: false, isOptOut, replyId: created.id },
      },
    });

    cancelledFollowUps = await cancelPendingFollowUps({ message, reply: created });
    if (cancelledFollowUps > 0 || (message.followUpDueAt && !message.followUpSentAt)) {
      await prisma.event.create({
        data: {
          messageId: message.id,
          type: "FOLLOWUP_CANCELLED",
          meta: { reason: "REPLIED", replyId: created.id },
        },
      });
    }

    let suppressed = false;
    if (isOptOut || label === "NO") {
      const reason = isOptOut ? "UNSUBSCRIBED" : "MANUAL";
      await prisma.suppressionEntry.upsert({
        where: { userId_email: { userId: message.userId, email: fromEmail } },
        update: {},
        create: { userId: message.userId, email: fromEmail, reason },
      });
      await stopOtherMail({ message, fromEmail, reply: created });
      await audit(message.userId, "SUPPRESSION_ADDED", {
        reason,
        messageId: message.id,
        replyId: created.id,
      });
      suppressed = true;
    }

    log(logger, "info", "reply_processed", {
      messageId: message.id,
      replyId: created.id,
      label,
      isOptOut,
      suppressed,
      cancelledFollowUps,
    });

    return {
      action: "replied",
      replyId: created.id,
      messageId: message.id,
      label,
      isOptOut,
      suppressed,
      cancelledFollowUps,
    };
  }

  return { processIncomingReply };
}

export async function pollRepliesOnce({
  prisma,
  imapClient,
  imapUser = "",
  ownerUserId,
  logger = () => {},
  now = () => new Date(),
  audit = async () => {},
} = {}) {
  const since = new Date(now().getTime() - 30 * 24 * 60 * 60 * 1000);
  const incoming = await imapClient.listRecent({ since, limit: 100 });
  const { processIncomingReply } = createReplyProcessor({ prisma, audit, logger, now });
  let processed = 0;
  let duplicates = 0;
  let skipped = 0;
  for (const reply of Array.isArray(incoming) ? incoming : []) {
    const result = await processIncomingReply({ ownerUserId, imapUser, reply });
    if (result.action === "duplicate") duplicates += 1;
    else if (result.action === "skipped") skipped += 1;
    else processed += 1;
  }
  log(logger, "info", "imap_poll_done", {
    fetched: Array.isArray(incoming) ? incoming.length : 0,
    processed,
    duplicates,
    skipped,
  });
  return { fetched: Array.isArray(incoming) ? incoming.length : 0, processed, duplicates, skipped };
}

// Poll loop for the worker. An IMAP error skips the round and retries next round.
export function createReplyPoller({
  prisma,
  imapClient,
  imapUser = "",
  logger = () => {},
  now = () => new Date(),
  audit = async () => {},
  intervalMs = 180000,
} = {}) {
  let timer = null;
  let running = false;

  async function resolveOwner() {
    const email = normalizeEmail(imapUser);
    if (!email) return null;
    const mailbox = await prisma.mailbox.findFirst({
      where: { email },
      select: { userId: true },
    });
    if (mailbox?.userId) return mailbox.userId;
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  async function pollOnce() {
    if (running) return { skipped: true, reason: "ALREADY_RUNNING" };
    running = true;
    try {
      const ownerUserId = await resolveOwner();
      if (!ownerUserId) {
        log(logger, "warn", "imap_no_owner");
        return { skipped: true, reason: "NO_OWNER" };
      }
      return await pollRepliesOnce({
        prisma,
        imapClient,
        imapUser,
        ownerUserId,
        logger,
        now,
        audit,
      });
    } catch (error) {
      log(logger, "warn", "imap_poll_failed", { error: error?.name ?? "Error" });
      return { error: error?.name ?? "Error" };
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer) return;
    pollOnce().catch(() => {});
    timer = setInterval(() => {
      pollOnce().catch(() => {});
    }, Math.max(30000, Number(intervalMs) || 180000));
    if (typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { start, stop, pollOnce };
}
