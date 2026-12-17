import { createCampaignHealthChecker } from "@coldfire/core";

// Apply one verified provider mail event to the database.
// - Only moves status forward inside the allowed source states.
// - Bounce and complaint add a suppression entry and re-check campaign health.
// - The provider event id is stored in the event meta, so retries do not add rows twice.
// - No mail body, no provider payload, no key is written to logs.

function suppressionReasonFor(type) {
  if (type === "BOUNCED") return "BOUNCED";
  if (type === "COMPLAINED") return "COMPLAINED";
  return null;
}

export function createMailEventHandler({ prisma, audit, logger = () => {} } = {}) {
  const checkCampaignHealth = createCampaignHealthChecker({ prisma, logger });

  return async function handleMailEvent(event, eventId = "") {
    const { action, providerMessageId, type } = event ?? {};
    if (!action) return { handled: false, reason: "IGNORED_EVENT" };

    const message = await prisma.message.findFirst({
      where: { providerMessageId },
      select: {
        id: true,
        status: true,
        userId: true,
        campaignId: true,
        contact: { select: { email: true } },
      },
    });
    if (!message) return { handled: false, reason: "UNKNOWN_MESSAGE" };

    const safeEventId = String(eventId ?? "").trim().slice(0, 200);
    if (safeEventId) {
      const seen = await prisma.event.findFirst({
        where: {
          messageId: message.id,
          type: action.type,
          meta: { path: ["eventId"], equals: safeEventId },
        },
        select: { id: true },
      });
      if (seen) return { handled: true, duplicate: true, type: action.type };
    }

    if (action.status && action.from.includes(message.status)) {
      await prisma.message.updateMany({
        where: { id: message.id, status: message.status },
        data: { status: action.status },
      });
    }

    const meta = { provider: "resend", type };
    if (safeEventId) meta.eventId = safeEventId;
    await prisma.event.create({
      data: { messageId: message.id, type: action.type, meta },
    });

    const suppressionReason = suppressionReasonFor(action.type);
    if (!suppressionReason) {
      return { handled: true, type: action.type };
    }

    await prisma.suppressionEntry.upsert({
      where: {
        userId_email: { userId: message.userId, email: message.contact.email },
      },
      update: {},
      create: {
        userId: message.userId,
        email: message.contact.email,
        reason: suppressionReason,
      },
    });
    await audit(message.userId, "SUPPRESSION_ADDED", {
      reason: suppressionReason,
      messageId: message.id,
    });

    const health = await checkCampaignHealth(message.campaignId);
    return {
      handled: true,
      type: action.type,
      suppressed: suppressionReason,
      paused: health.paused,
    };
  };
}
