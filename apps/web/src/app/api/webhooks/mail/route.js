import {
  AppError,
  ERROR_CODES,
  ok,
  parseMailWebhookEvent,
  verifyWebhookSignature,
} from "@coldfire/core";
import { prisma } from "@coldfire/db";
import { route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createMailEventHandler } from "@/lib/mail-events";
import { getClientIp } from "@/lib/rate-limit";

// Resend mail webhook: delivered, opened, bounced, complained.
// No session and no CSRF: the provider calls this route.
// Security: Svix signature check with EMAIL_WEBHOOK_SECRET, timestamp window,
// raw body size cap, event shape check, replay guard on the provider event id.
// The route never trusts the body before the signature passes.

const MAX_WEBHOOK_BYTES = 64 * 1024;

const handleMailEvent = createMailEventHandler({
  prisma,
  audit,
  logger: (entry) => console.error(JSON.stringify(entry)),
});

export const POST = route(
  async (request, { env }) => {
    if (!env.emailWebhookSecret) {
      console.error("mail_webhook_not_configured");
      throw new AppError(
        ERROR_CODES.SERVICE_UNAVAILABLE,
        "Mail webhook is not configured.",
      );
    }

    const declared = Number(request.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BYTES) {
      throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, "Request body is too large.");
    }
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_WEBHOOK_BYTES) {
      throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, "Request body is too large.");
    }
    if (!raw) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Request body is empty.");
    }

    const verified = verifyWebhookSignature({
      secret: env.emailWebhookSecret,
      headers: request.headers,
      payload: raw,
      nowMs: Date.now(),
    });
    if (!verified.ok) {
      console.error("mail_webhook_bad_signature", verified.reason);
      throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Invalid webhook signature.");
    }

    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Request body is not valid JSON.");
    }

    const event = parseMailWebhookEvent(payload);
    if (!event) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Unknown webhook event.");
    }

    const result = await handleMailEvent(event, verified.id ?? "");
    return ok({ received: true, ...result });
  },
  {
    auth: "none",
    csrf: false,
    rateLimits: (request) => [
      { key: `mail-webhook:ip:${getClientIp(request)}`, limit: 600, windowSeconds: 60 },
    ],
  },
);
