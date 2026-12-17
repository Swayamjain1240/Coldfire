import { prisma } from "@coldfire/db";
import { AppError, ERROR_CODES, ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { enqueueGenerateJobs } from "@/lib/queue";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Phase 6: write a new draft for one contact. Only draft mail can be regenerated.
export const POST = route(
  async (request, { user, env, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found.");
    }

    const message = await prisma.message.findFirst({
      where: { id, userId: user.id },
      select: {
        id: true,
        campaignId: true,
        contactId: true,
        status: true,
        campaign: { select: { status: true } },
      },
    });
    if (!message) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found.");
    }
    if (!["DRAFT", "NEEDS_REVIEW"].includes(message.status)) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Only draft mail can be regenerated.");
    }
    if (["PAUSED", "STOPPED"].includes(message.campaign.status)) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        `This campaign is ${message.campaign.status.toLowerCase()}. Start a new campaign to write drafts.`,
      );
    }

    try {
      await enqueueGenerateJobs(env.redisUrl, [
        {
          campaignId: message.campaignId,
          contactId: message.contactId,
          messageId: message.id,
        },
      ]);
    } catch {
      throw new AppError(
        ERROR_CODES.SERVICE_UNAVAILABLE,
        "Queue is not available. Check Redis and try again.",
      );
    }

    await audit(user.id, "MESSAGE_REGENERATE_QUEUED", { messageId: message.id });
    return ok({ queued: true });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `message-regenerate:user:${user.id}`, limit: 10, windowSeconds: 60 },
    ],
  },
);
