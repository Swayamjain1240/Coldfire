import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  messageEditSchema,
  ok,
  parseInput,
} from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Phase 6: edit a draft (subject and body) before approve.
// Approved or queued mail cannot be edited here.
export const PATCH = route(
  async (request, { user, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found.");
    }

    const body = await readJson(request);
    const { data, fields } = parseInput(messageEditSchema, body);
    if (fields) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the request and try again.", { fields });
    }

    const message = await prisma.message.findFirst({
      where: { id, userId: user.id },
      select: { id: true, status: true },
    });
    if (!message) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Message not found.");
    }
    if (!["DRAFT", "NEEDS_REVIEW"].includes(message.status)) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "Only draft mail can be edited. Approved or sent mail stays as it is.",
      );
    }

    await prisma.message.update({
      where: { id: message.id },
      data: { subject: data.subject, body: data.body },
    });

    await audit(user.id, "MESSAGE_EDITED", { messageId: message.id });
    return ok({ id: message.id, status: message.status });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `message-edit:user:${user.id}`, limit: 60, windowSeconds: 60 },
    ],
  },
);
