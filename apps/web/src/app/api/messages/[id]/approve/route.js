import { prisma } from "@coldfire/db";
import { AppError, ERROR_CODES, ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { audit } from "@/lib/audit";
import {
  computeExistingKeys,
  issuesToFields,
  verifyMessage,
} from "@/lib/review";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Phase 6: approve one draft. The mail must pass the checks (footer, facts,
// links, no copy-paste duplicate) before it can move to APPROVED.
export const PATCH = route(
  async (request, { user, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found.");
    }

    const message = await prisma.message.findFirst({
      where: { id, userId: user.id },
      select: {
        id: true,
        campaignId: true,
        status: true,
        subject: true,
        body: true,
        contact: { select: { name: true, company: true } },
        campaign: { select: { name: true } },
      },
    });
    if (!message) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found.");
    }
    if (message.status === "APPROVED") {
      return ok({ id: message.id, status: "APPROVED" });
    }
    if (!["DRAFT", "NEEDS_REVIEW"].includes(message.status)) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "Only draft mail can be approved.",
      );
    }

    const profile = await prisma.senderProfile.findUnique({
      where: { userId: user.id },
    });
    if (!profile) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Save your sender profile first.");
    }

    const existingKeys = await computeExistingKeys({
      prisma,
      campaignId: message.campaignId,
      excludeMessageId: message.id,
    });
    const verdict = verifyMessage({ message, profile, existingKeys });
    if (!verdict.ok) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "Mail checks failed. Edit the draft and try again.",
        { fields: issuesToFields(verdict.issues) },
      );
    }

    const updated = await prisma.message.updateMany({
      where: { id: message.id, status: { in: ["DRAFT", "NEEDS_REVIEW"] } },
      data: { status: "APPROVED", lastError: null },
    });
    if (updated.count === 0) {
      throw new AppError(ERROR_CODES.CONFLICT, "Message changed. Reload and try again.");
    }

    await prisma.event.create({
      data: { messageId: message.id, type: "APPROVED", meta: { by: "user" } },
    });
    await audit(user.id, "MESSAGE_APPROVED", { messageId: message.id });

    return ok({ id: message.id, status: "APPROVED" });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `message-approve:user:${user.id}`, limit: 60, windowSeconds: 60 },
    ],
  },
);
