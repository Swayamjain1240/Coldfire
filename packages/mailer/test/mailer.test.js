import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  MailProviderError,
  createCaptureMailer,
  createMailerFromConfig,
  createResendMailer,
  isRetryableMailError,
  prepareMail,
} from "../src/index.js";

test("prepareMail rewrites the recipient in test mode", () => {
  const mail = prepareMail(
    { from: "Asha <asha@example.com>", to: "HR@Acme.com", subject: "Hello", text: "Body" },
    { testMode: true, testInbox: "MyInbox@Example.com" },
  );
  assert.equal(mail.to, "myinbox@example.com");
  assert.equal(mail.originalTo, "hr@acme.com");
  assert.equal(mail.subject, "[TEST] Hello");
  assert.equal(mail.redirected, true);
  assert.ok(mail.text.startsWith("[Test mail. Real recipient: hr@acme.com]"));
  assert.equal(mail.from, "Asha <asha@example.com>");
});

test("prepareMail leaves the mail alone when test mode is off", () => {
  const mail = prepareMail(
    { from: "Asha <asha@example.com>", to: "hr@acme.com", subject: "Hello", text: "Body" },
    { testMode: false, testInbox: "" },
  );
  assert.equal(mail.to, "hr@acme.com");
  assert.equal(mail.subject, "Hello");
  assert.equal(mail.redirected, false);
});

test("prepareMail fails without TEST_INBOX in test mode", () => {
  assert.throws(
    () =>
      prepareMail(
        { from: "a@b.com", to: "hr@acme.com", subject: "Hi", text: "Body" },
        { testMode: true, testInbox: "" },
      ),
    /TEST_INBOX/,
  );
});

test("capture mailer writes a private outbox record", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coldfire-outbox-"));
  try {
    const mailer = createCaptureMailer({ outboxDir: dir });
    const mail = prepareMail(
      { from: "Asha <asha@example.com>", to: "hr@acme.com", subject: "Intro", text: "Hello" },
      { testMode: true, testInbox: "test@example.com" },
    );
    const result = await mailer.send(mail, { idempotencyKey: "key-1" });
    assert.equal(result.provider, "capture");
    assert.ok(result.id.startsWith("capture-"));

    const files = await fs.readdir(dir);
    assert.equal(files.length, 1);
    const record = JSON.parse(await fs.readFile(path.join(dir, files[0]), "utf8"));
    assert.equal(record.to, "test@example.com");
    assert.equal(record.originalTo, "hr@acme.com");
    assert.equal(record.subject, "[TEST] Intro");
    assert.equal(record.idempotencyKey, "key-1");
    assert.equal(record.redirected, true);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("capture mailer needs a folder", () => {
  assert.throws(() => createCaptureMailer({}), /outboxDir/);
});

test("resend adapter sends one request with idempotency key", async () => {
  let seen = null;
  const fakeFetch = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ id: "msg_123" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const mailer = createResendMailer({ apiKey: "re_test", fetchImpl: fakeFetch });
  const result = await mailer.send(
    {
      from: "Asha <asha@example.com>",
      to: "test@example.com",
      subject: "[TEST] Intro",
      text: "Hello",
    },
    { idempotencyKey: "key-1" },
  );
  assert.equal(result.id, "msg_123");
  assert.equal(result.provider, "resend");
  assert.equal(seen.url, "https://api.resend.com/emails");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.redirect, "error");
  assert.ok(seen.init.signal instanceof AbortSignal, "request has a timeout signal");
  assert.equal(seen.init.headers.Authorization, "Bearer re_test");
  assert.equal(seen.init.headers["Idempotency-Key"], "key-1");
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body.to, ["test@example.com"]);
  assert.equal(body.from, "Asha <asha@example.com>");
  assert.equal(body.subject, "[TEST] Intro");
  assert.equal(body.text, "Hello");
});

test("resend errors: 429 and 5xx retry, 400 does not", async () => {
  const reply = (status) => async () => new Response(JSON.stringify({ message: "x" }), { status });
  const mail = { from: "a@b.com", to: "t@e.com", subject: "s", text: "t" };

  for (const status of [429, 500, 503]) {
    const mailer = createResendMailer({ apiKey: "k", fetchImpl: reply(status) });
    await assert.rejects(
      () => mailer.send(mail),
      (error) => error instanceof MailProviderError && error.status === status && error.retryable === true,
    );
  }

  const bad = createResendMailer({ apiKey: "k", fetchImpl: reply(400) });
  await assert.rejects(
    () => bad.send(mail),
    (error) => error instanceof MailProviderError && error.status === 400 && error.retryable === false,
  );
});

test("resend network failure is retryable", async () => {
  const mailer = createResendMailer({
    apiKey: "k",
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(
    () => mailer.send({ from: "a@b.com", to: "t@e.com", subject: "s", text: "t" }),
    (error) => isRetryableMailError(error) === true && error.retryable === true,
  );
});

test("resend request timeout is a retryable provider error", async () => {
  const mailer = createResendMailer({
    apiKey: "k",
    timeoutMs: 10,
    fetchImpl: async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    },
  });
  await assert.rejects(
    () => mailer.send({ from: "a@b.com", to: "t@e.com", subject: "s", text: "t" }),
    (error) =>
      error instanceof MailProviderError && error.status === 0 && isRetryableMailError(error) === true,
  );
});

test("createMailerFromConfig picks capture or resend", () => {
  const capture = createMailerFromConfig({ mailTransport: "capture", outboxDir: os.tmpdir() });
  assert.equal(capture.name, "capture");
  const resend = createMailerFromConfig({ mailTransport: "resend", resendApiKey: "re_x" });
  assert.equal(resend.name, "resend");
  assert.throws(() => createMailerFromConfig({ mailTransport: "resend", resendApiKey: "" }), /API key/);
});
