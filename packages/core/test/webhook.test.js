import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  MAIL_EVENT_ACTIONS,
  WEBHOOK_TOLERANCE_SECONDS,
  parseMailWebhookEvent,
  parseWebhookSecret,
  verifyWebhookSignature,
} from "../src/webhook.js";

const SECRET_BYTES = Buffer.from("coldfire-webhook-test-key-32byte");
const SECRET = `whsec_${SECRET_BYTES.toString("base64")}`;
const NOW = Date.UTC(2026, 11, 17, 10, 0, 0);

function sign({ id = "msg_evt_1", ts = Math.floor(NOW / 1000), body, secret = SECRET_BYTES }) {
  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${id}.${ts}.${body}`)
    .digest("base64");
  return {
    "svix-id": id,
    "svix-timestamp": String(ts),
    "svix-signature": `v1,${signature}`,
  };
}

test("parseWebhookSecret accepts whsec_ base64 and rejects empty", () => {
  const key = parseWebhookSecret(SECRET);
  assert.equal(key.length, SECRET_BYTES.length);
  assert.equal(parseWebhookSecret(""), null);
  assert.equal(parseWebhookSecret("whsec_"), null);
});

test("verifyWebhookSignature accepts a valid Svix signature", () => {
  const body = JSON.stringify({ type: "email.delivered", data: { email_id: "re_1" } });
  const headers = sign({ body });
  const result = verifyWebhookSignature({ secret: SECRET, headers, payload: body, nowMs: NOW });
  assert.deepEqual(result, { ok: true, reason: "OK", id: "msg_evt_1" });
});

test("verifyWebhookSignature accepts a Headers-like object and multiple signatures", () => {
  const body = "{}";
  const good = sign({ body });
  const headers = {
    get(name) {
      if (name === "svix-id") return good["svix-id"];
      if (name === "svix-timestamp") return good["svix-timestamp"];
      if (name === "svix-signature") return `v1,badbadbad ${good["svix-signature"]}`;
      return null;
    },
  };
  const result = verifyWebhookSignature({ secret: SECRET, headers, payload: body, nowMs: NOW });
  assert.equal(result.ok, true);
});

test("verifyWebhookSignature rejects tampered body, wrong key and missing headers", () => {
  const body = JSON.stringify({ type: "email.opened", data: { email_id: "re_1" } });
  const headers = sign({ body });

  const tampered = verifyWebhookSignature({
    secret: SECRET,
    headers,
    payload: body.replace("re_1", "re_2"),
    nowMs: NOW,
  });
  assert.deepEqual(tampered, { ok: false, reason: "BAD_SIGNATURE" });

  const wrongKey = verifyWebhookSignature({
    secret: `whsec_${Buffer.from("another-key-another-key-another").toString("base64")}`,
    headers,
    payload: body,
    nowMs: NOW,
  });
  assert.deepEqual(wrongKey, { ok: false, reason: "BAD_SIGNATURE" });

  const missing = verifyWebhookSignature({
    secret: SECRET,
    headers: { "svix-id": "msg_evt_1" },
    payload: body,
    nowMs: NOW,
  });
  assert.deepEqual(missing, { ok: false, reason: "MISSING_HEADERS" });

  assert.deepEqual(
    verifyWebhookSignature({ secret: "", headers, payload: body, nowMs: NOW }),
    { ok: false, reason: "NO_SECRET" },
  );
});

test("verifyWebhookSignature rejects old and future timestamps", () => {
  const body = "{}";
  const oldTs = Math.floor(NOW / 1000) - WEBHOOK_TOLERANCE_SECONDS - 1;
  const oldHeaders = sign({ body, ts: oldTs });
  assert.deepEqual(
    verifyWebhookSignature({ secret: SECRET, headers: oldHeaders, payload: body, nowMs: NOW }),
    { ok: false, reason: "STALE_TIMESTAMP" },
  );

  const futureTs = Math.floor(NOW / 1000) + WEBHOOK_TOLERANCE_SECONDS + 1;
  const futureHeaders = sign({ body, ts: futureTs });
  assert.deepEqual(
    verifyWebhookSignature({ secret: SECRET, headers: futureHeaders, payload: body, nowMs: NOW }),
    { ok: false, reason: "STALE_TIMESTAMP" },
  );

  const badHeaders = { "svix-id": "x", "svix-timestamp": "nope", "svix-signature": "v1,abc" };
  assert.deepEqual(
    verifyWebhookSignature({ secret: SECRET, headers: badHeaders, payload: body, nowMs: NOW }),
    { ok: false, reason: "BAD_TIMESTAMP" },
  );
});

test("parseMailWebhookEvent maps known Resend events and ignores others", () => {
  const delivered = parseMailWebhookEvent({
    type: "email.delivered",
    data: { email_id: "re_123" },
  });
  assert.equal(delivered.providerMessageId, "re_123");
  assert.equal(delivered.action, MAIL_EVENT_ACTIONS["email.delivered"]);
  assert.equal(delivered.action.type, "DELIVERED");

  const clicked = parseMailWebhookEvent({ type: "email.clicked", data: { email_id: "re_1" } });
  assert.equal(clicked.action.type, "OPENED");

  const bounced = parseMailWebhookEvent({ type: "email.bounced", data: { email_id: "re_1" } });
  assert.equal(bounced.action.status, "BOUNCED");

  const complained = parseMailWebhookEvent({ type: "email.complained", data: { email_id: "re_1" } });
  assert.equal(complained.action.type, "COMPLAINED");
  assert.equal(complained.action.status, null);

  const unknown = parseMailWebhookEvent({ type: "email.delivery_delayed", data: { email_id: "re_1" } });
  assert.equal(unknown.action, null);

  assert.equal(parseMailWebhookEvent({ type: "email.delivered", data: {} }), null);
  assert.equal(parseMailWebhookEvent({ type: "email.delivered" }), null);
  assert.equal(parseMailWebhookEvent({ data: { email_id: "re_1" } }), null);
  assert.equal(parseMailWebhookEvent(null), null);
  assert.equal(parseMailWebhookEvent([]), null);
  assert.equal(
    parseMailWebhookEvent({ type: "email.delivered", data: { email_id: "x".repeat(201) } }),
    null,
  );
});
