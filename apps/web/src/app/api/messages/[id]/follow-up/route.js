import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  followUpStopSchema,
  ok,
  parseInput,
} from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { cancelPendingFollowUps } from "@/lib/replies";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Phase 7: turn follow-ups off for one contact. The delayed check is skipped and
// any queued follow-up mail for the contact is stopped.
export const PATCH = route(
  async (request, { user, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found.");
    }

    const body = await readJson(request);
    const { data, fields } = parseInput(followUpStopSchema, body);
    if (fields) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the request and try again.", { fields });
    }
    void data;

    const message = await prisma.message.findFirst({
      where: { id, userId: user.id },
      select: { id: true, contactId: true, followUpDisabled: true, followUpSentAt: true },
    });
    if (!message) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found.");
    }

    const cancelledIds = await cancelPendingFollowUps({
      prisma,
      userId: user.id,
      contactId: message.contactId,
      reason: "FOLLOWUP_DISABLED",
    });

    await prisma.message.update({
      where: { id: message.id },
      data: { followUpDisabled: true, followUpDueAt: null },
    });
    await prisma.event.create({
      data: {
        messageId: message.id,
        type: "FOLLOWUP_DISABLED",
        meta: { by: "user", cancelled: cancelledIds.length },
      },
    });
    await audit(user.id, "FOLLOWUP_DISABLED", {
      messageId: message.id,
      cancelled: cancelledIds.length,
    });

    return ok({
      id: message.id,
      followUpDisabled: true,
      cancelledFollowUps: cancelledIds.length,
    });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `followup-stop:user:${user.id}`, limit: 60, windowSeconds: 60 },
    ],
  },
);
