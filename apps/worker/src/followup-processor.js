import {
  buildFollowUpMail,
  canSendFollowUp,
  followUpIdempotencyKey,
} from "@coldfire/core";

// Delayed follow-up check. One job = one sent message, about 4 days later.
// Rules:
// - Only for a mail that was sent and not answered (AUTO_REPLY does not count as an answer).
// - No follow-up if suppressed, campaign paused/stopped, disabled by the user, or a follow-up exists.
// - Exactly one short follow-up per contact, ever. The follow-up mail never schedules another.
// - The follow-up goes through the normal send queue and safety limits.
// - No mail body or key in logs.

function log(logger, level, event, data = {}) {
  logger({ ts: new Date().toISOString(), level, event, ...data });
}

export function createFollowUpProcessor({
  prisma,
  enqueueSend = null,
  now = () => Date.now(),
  logger = () => {},
} = {}) {
  async function processFollowUpJob(job) {
    const messageId = job?.data?.messageId;
    if (!messageId) return { action: "skipped", reason: "NO_MESSAGE_ID" };

    const message = await prisma.message.findUnique({
      where: { id: messageId },
      include: {
        campaign: { select: { id: true, name: true, status: true } },
        contact: { select: { id: true, email: true, name: true, company: true } },
        user: { select: { senderProfile: true } },
      },
    });
    if (!message) return { action: "skipped", reason: "MESSAGE_NOT_FOUND" };

    const suppressedRow = await prisma.suppressionEntry.findUnique({
      where: { userId_email: { userId: message.userId, email: message.contact.email } },
      select: { id: true },
    });
    const verdict = canSendFollowUp({
      message,
      suppressed: Boolean(suppressedRow),
      campaignStatus: message.campaign.status,
    });
    if (!verdict.eligible) {
      log(logger, "info", "followup_skipped", { messageId, reason: verdict.reason });
      return { action: "skipped", reason: verdict.reason };
    }

    const profile = message.user?.senderProfile;
    if (!profile) return { action: "skipped", reason: "PROFILE_MISSING" };

    const key = followUpIdempotencyKey(message.campaignId, message.contactId);
    const existing = await prisma.message.findUnique({
      where: { idempotencyKey: key },
      select: { id: true },
    });
    if (existing) {
      await prisma.message.update({
        where: { id: message.id },
        data: { followUpSentAt: new Date(now()) },
      });
      return { action: "skipped", reason: "FOLLOWUP_EXISTS" };
    }

    const mail = buildFollowUpMail({
      profile,
      contact: message.contact,
      originalSubject: message.subject,
    });
    const nowDate = new Date(now());
    const wasCompleted = message.campaign.status === "COMPLETED";

    let followUp;
    try {
      followUp = await prisma.message.create({
        data: {
          campaignId: message.campaignId,
          contactId: message.contactId,
          userId: message.userId,
          subject: mail.subject.slice(0, 200),
          body: mail.text.slice(0, 5000),
          status: "QUEUED",
          idempotencyKey: key,
          isFollowUp: true,
          scheduledAt: nowDate,
        },
        select: { id: true },
      });
    } catch (error) {
      if (error?.code === "P2002") {
        return { action: "skipped", reason: "FOLLOWUP_EXISTS" };
      }
      throw error;
    }

    await prisma.message.update({
      where: { id: message.id },
      data: { followUpSentAt: nowDate },
    });
    if (wasCompleted) {
      await prisma.campaign.update({
        where: { id: message.campaignId },
        data: { status: "SENDING", pausedReason: null },
      });
    }

    try {
      if (enqueueSend) await enqueueSend(followUp.id);
    } catch (error) {
      await prisma.message.delete({ where: { id: followUp.id } }).catch(() => {});
      await prisma.message
        .update({ where: { id: message.id }, data: { followUpSentAt: null } })
        .catch(() => {});
      if (wasCompleted) {
        await prisma.campaign
          .update({ where: { id: message.campaignId }, data: { status: "COMPLETED" } })
          .catch(() => {});
      }
      log(logger, "error", "followup_enqueue_failed", {
        messageId,
        error: error?.name ?? "Error",
      });
      throw error;
    }

    await prisma.event.create({
      data: {
        messageId: message.id,
        type: "FOLLOWUP_QUEUED",
        meta: { followUpMessageId: followUp.id },
      },
    });
    log(logger, "info", "followup_queued", {
      messageId,
      followUpMessageId: followUp.id,
      campaignId: message.campaignId,
    });

    return { action: "followup_queued", messageId, followUpMessageId: followUp.id };
  }

  return { processFollowUpJob };
}
