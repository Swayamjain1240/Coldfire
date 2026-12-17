import crypto from "node:crypto";

// Provider webhook helpers. Pure functions: no DB, no env.
// Resend signs webhooks with the Svix scheme:
// headers svix-id, svix-timestamp, svix-signature.
// Signed content: `${id}.${timestamp}.${rawBody}` with HMAC-SHA256.
// Secret: "whsec_" + base64 key.

export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;
export const WEBHOOK_EVENT_ID_MAX = 200;

// Resend event type -> message status change and event row type.
export const MAIL_EVENT_ACTIONS = Object.freeze({
  "email.delivered": { type: "DELIVERED", status: "DELIVERED", from: ["SENT"] },
  "email.opened": { type: "OPENED", status: "OPENED", from: ["SENT", "DELIVERED"] },
  "email.clicked": { type: "OPENED", status: "OPENED", from: ["SENT", "DELIVERED"] },
  "email.bounced": {
    type: "BOUNCED",
    status: "BOUNCED",
    from: ["SENT", "DELIVERED", "OPENED"],
  },
  "email.complained": { type: "COMPLAINED", status: null, from: [] },
});

function headerValue(headers, name) {
  if (!headers) return "";
  if (typeof headers.get === "function") {
    return String(headers.get(name) ?? "").trim();
  }
  const value = headers[name] ?? headers[name.toLowerCase()];
  return String(value ?? "").trim();
}

export function parseWebhookSecret(secret) {
  const value = String(secret ?? "").trim();
  const body = value.startsWith("whsec_") ? value.slice(6) : value;
  if (!body) return null;
  const key = Buffer.from(body, "base64");
  return key.length > 0 ? key : null;
}

// Check the provider signature and the timestamp window.
export function verifyWebhookSignature({
  secret,
  headers,
  payload,
  nowMs = Date.now(),
  toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS,
}) {
  const key = parseWebhookSecret(secret);
  if (!key) return { ok: false, reason: "NO_SECRET" };

  const id = headerValue(headers, "svix-id");
  const timestamp = headerValue(headers, "svix-timestamp");
  const signatureHeader = headerValue(headers, "svix-signature");
  if (!id || !timestamp || !signatureHeader) {
    return { ok: false, reason: "MISSING_HEADERS" };
  }

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: "BAD_TIMESTAMP" };
  if (Math.abs(nowMs / 1000 - ts) > toleranceSeconds) {
    return { ok: false, reason: "STALE_TIMESTAMP" };
  }

  const signed = `${id}.${timestamp}.${String(payload ?? "")}`;
  const expected = Buffer.from(crypto.createHmac("sha256", key).update(signed).digest("base64"));

  const parts = signatureHeader.split(" ").map((part) => part.trim()).filter(Boolean);
  for (const part of parts) {
    const comma = part.indexOf(",");
    if (comma <= 0) continue;
    const version = part.slice(0, comma);
    const signature = part.slice(comma + 1);
    if (version !== "v1" || !signature) continue;
    const got = Buffer.from(signature);
    if (got.length === expected.length && crypto.timingSafeEqual(got, expected)) {
      return { ok: true, reason: "OK", id };
    }
  }
  return { ok: false, reason: "BAD_SIGNATURE" };
}

// Validate the event shape. Returns null for a bad payload.
// Unknown event types return action: null so the route can ignore them.
export function parseMailWebhookEvent(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const type = typeof payload.type === "string" ? payload.type.trim().toLowerCase() : "";
  const data = payload.data;
  if (!type || !data || typeof data !== "object" || Array.isArray(data)) return null;

  const providerMessageId = typeof data.email_id === "string" ? data.email_id.trim() : "";
  if (!providerMessageId || providerMessageId.length > WEBHOOK_EVENT_ID_MAX) return null;

  const action = MAIL_EVENT_ACTIONS[type] ?? null;
  return { type, providerMessageId, action };
}
