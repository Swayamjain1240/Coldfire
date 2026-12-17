import { shouldPauseCampaign } from "./safety.js";

// Campaign health check shared by the worker and the webhook route.
// Pauses a SENDING campaign when bounce is over 2% or complaint over 0.1%.
// Takes a Prisma client so this file has no direct DB import.

export function createCampaignHealthChecker({ prisma, logger = () => {} } = {}) {
  return async function checkCampaignHealth(campaignId) {
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { id: true, userId: true, status: true },
    });
    if (!campaign || campaign.status !== "SENDING") {
      return { paused: false, reason: null };
    }

    const [sent, bounced, complained] = await Promise.all([
      prisma.message.count({
        where: {
          campaignId,
          status: { in: ["SENT", "DELIVERED", "OPENED", "REPLIED", "BOUNCED"] },
        },
      }),
      prisma.message.count({ where: { campaignId, status: "BOUNCED" } }),
      prisma.event.count({ where: { type: "COMPLAINED", message: { campaignId } } }),
    ]);

    const verdict = shouldPauseCampaign({ sent, bounced, complained });
    if (!verdict.pause) {
      return { paused: false, reason: null, sent, bounced, complained };
    }

    const updated = await prisma.campaign.updateMany({
      where: { id: campaignId, status: "SENDING" },
      data: { status: "PAUSED", pausedReason: verdict.reason },
    });

    if (updated.count > 0) {
      await prisma.auditLog
        .create({
          data: {
            userId: campaign.userId,
            action: "CAMPAIGN_PAUSED",
            meta: {
              campaignId,
              reason: verdict.reason,
              sent,
              bounced,
              complained,
            },
          },
        })
        .catch(() => {});
      logger({
        ts: new Date().toISOString(),
        level: "warn",
        event: "campaign_paused",
        campaignId,
        reason: verdict.reason,
        sent,
        bounced,
        complained,
      });
    }

    return { paused: updated.count > 0, reason: verdict.reason, sent, bounced, complained };
  };
}

