import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { applyTestMode } from "@coldfire/core";

// Mailer adapter over providers with a test-mode wrapper.
// - prepareMail: test mode rewrites the recipient to TEST_INBOX.
// - capture: development transport. Writes a JSON file in a private local outbox.
// - resend: real provider. Called only when RESEND_API_KEY is set.

export function prepareMail({ from, to, subject, text }, { testMode = true, testInbox = "" } = {}) {
  return applyTestMode({ from, to, subject, text }, { testMode: Boolean(testMode), testInbox });
}

export class MailProviderError extends Error {
  constructor(message, { status = 0, retryable = false } = {}) {
    super(message);
    this.name = "MailProviderError";
    this.status = status;
    this.retryable = retryable;
  }
}

// 429 and 5xx are soft errors. Bad request and auth errors are hard errors.
export function isRetryableMailError(error) {
  if (!error) return false;
  if (error instanceof MailProviderError) return error.retryable === true;
  if (error.status === 429 || error.status >= 500) return true;
  if (error.name === "TypeError") return true;
  return false;
}

export function createCaptureMailer({ outboxDir } = {}) {
  if (!outboxDir) {
    throw new Error("Capture mailer needs outboxDir.");
  }

  return {
    name: "capture",
    async send(mail, { idempotencyKey } = {}) {
      const id = `capture-${crypto.randomUUID()}`;
      const record = {
        id,
        provider: "capture",
        from: mail.from ?? "",
        to: mail.to,
        originalTo: mail.originalTo ?? mail.to,
        redirected: Boolean(mail.redirected),
        subject: mail.subject,
        text: mail.text,
        idempotencyKey: idempotencyKey ?? null,
        createdAt: new Date().toISOString(),
      };
      await fs.mkdir(outboxDir, { recursive: true });
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
      const file = path.join(outboxDir, `${Date.now()}-${safeId}.json`);
      await fs.writeFile(file, JSON.stringify(record, null, 2), { mode: 0o600 });
      return { id, provider: "capture" };
    },
  };
}

export function createResendMailer({
  apiKey,
  fetchImpl = fetch,
  endpoint = "https://api.resend.com/emails",
  timeoutMs = 15000,
} = {}) {
  if (!apiKey) {
    throw new Error("Resend mailer needs an API key.");
  }

  return {
    name: "resend",
    async send(mail, { idempotencyKey } = {}) {
      const headers = {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      };
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            from: mail.from,
            to: [mail.to],
            subject: mail.subject,
            text: mail.text,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(Math.max(1, Number(timeoutMs) || 15000)),
        });
      } catch (error) {
        if (error instanceof MailProviderError) throw error;
        throw new MailProviderError("Mail provider request failed.", { status: 0, retryable: true });
      }

      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        const status = Number(response.status) || 0;
        throw new MailProviderError(`Mail provider rejected the request (${status}).`, {
          status,
          retryable: status === 429 || status >= 500,
        });
      }

      return {
        id: body?.id ?? `resend-${crypto.randomUUID()}`,
        provider: "resend",
      };
    },
  };
}

export function createMailerFromConfig({
  mailTransport = "capture",
  resendApiKey = "",
  outboxDir = "",
} = {}) {
  if (mailTransport === "resend") {
    return createResendMailer({ apiKey: resendApiKey });
  }
  return createCaptureMailer({ outboxDir });
}
