import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  ok,
  parseInput,
  replyUpdateSchema,
} from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { applyReplyLabel } from "@/lib/replies";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Phase 7: relabel a reply. A human label marks the mail REPLIED and cancels
// pending follow-ups. NO or an opt-out reply suppresses the address.
export const PATCH = route(
  async (request, { user, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Reply not found.");
    }

    const body = await readJson(request);
    const { data, fields } = parseInput(replyUpdateSchema, body);
    if (fields) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the request and try again.", { fields });
    }

    const reply = await prisma.reply.findFirst({
      where: { id, userId: user.id },
      select: {
        id: true,
        userId: true,
        fromEmail: true,
        isOptOut: true,
        receivedAt: true,
        label: true,
        messageId: true,
        message: {
          select: {
            id: true,
            contactId: true,
            status: true,
            replyAt: true,
            repliedAt: true,
          },
        },
      },
    });
    if (!reply) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Reply not found.");
    }

    const result = await applyReplyLabel({ prisma, reply, label: data.label });
    await audit(user.id, "REPLY_LABELED", {
      replyId: reply.id,
      messageId: reply.messageId,
      label: data.label,
      cancelled: result.cancelled,
    });
    if (result.suppressed) {
      await audit(user.id, "SUPPRESSION_ADDED", {
        reason: result.suppressionReason,
        messageId: reply.messageId,
        replyId: reply.id,
      });
    }

    return ok({
      id: reply.id,
      label: data.label,
      cancelledFollowUps: result.cancelled,
      suppressed: result.suppressed,
    });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `reply-label:user:${user.id}`, limit: 60, windowSeconds: 60 },
    ],
  },
);
