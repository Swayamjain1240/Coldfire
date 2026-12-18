import test from "node:test";
import assert from "node:assert/strict";
import { getWorkerEnv } from "../src/env.js";

const BASE = {
  DATABASE_URL: "postgresql://coldfire:coldfire@localhost:5433/coldfire",
  REDIS_URL: "redis://localhost:6379",
  MAIL_TEST_MODE: "true",
  TEST_INBOX: "test@example.com",
  MAIL_FROM: "Coldfire <hello@example.com>",
  RESEND_API_KEY: "",
};

test("test mode without a provider key uses the capture transport", () => {
  const env = getWorkerEnv(BASE);
  assert.equal(env.testMode, true);
  assert.equal(env.testInbox, "test@example.com");
  assert.equal(env.mailTransport, "capture");
  assert.ok(env.outboxDir.endsWith("outbox"));
});

test("test mode with a Resend key still uses Resend and keeps test mode", () => {
  const env = getWorkerEnv({ ...BASE, RESEND_API_KEY: "re_test" });
  assert.equal(env.testMode, true);
  assert.equal(env.mailTransport, "resend");
});

test("missing TEST_INBOX fails in test mode and names the var only", () => {
  assert.throws(
    () => getWorkerEnv({ ...BASE, TEST_INBOX: "" }),
    (error) => /TEST_INBOX/.test(error.message) && !/localhost/.test(error.message),
  );
});

test("missing MAIL_TEST_MODE defaults to test mode", () => {
  const env = getWorkerEnv({ ...BASE, MAIL_TEST_MODE: "" });
  assert.equal(env.testMode, true);
});

test("live mode needs a Resend key", () => {
  assert.throws(
    () => getWorkerEnv({ ...BASE, MAIL_TEST_MODE: "false" }),
    /RESEND_API_KEY/,
  );
  const env = getWorkerEnv({ ...BASE, MAIL_TEST_MODE: "false", RESEND_API_KEY: "re_test" });
  assert.equal(env.testMode, false);
  assert.equal(env.mailTransport, "resend");
});

test("AI writer defaults to offline when AI_API_KEY is empty", () => {
  const env = getWorkerEnv(BASE);
  assert.equal(env.aiProvider, "openai");
  assert.equal(env.aiApiKey, "");
  assert.equal(env.aiMode, "offline");
});

test("AI writer uses openai only with a key and a model", () => {
  const env = getWorkerEnv({ ...BASE, AI_PROVIDER: "openai", AI_API_KEY: "sk_test", AI_MODEL: "gpt-test" });
  assert.equal(env.aiMode, "openai");
  assert.equal(env.aiModel, "gpt-test");
  assert.equal(getWorkerEnv({ ...BASE, AI_PROVIDER: "offline", AI_API_KEY: "sk_test" }).aiMode, "offline");
});

test("AI key without a model and bad provider name fail without leaking values", () => {
  assert.throws(
    () => getWorkerEnv({ ...BASE, AI_API_KEY: "sk_secret_value" }),
    (error) => /AI_MODEL/.test(error.message) && !/sk_secret_value/.test(error.message),
  );
  assert.throws(
    () => getWorkerEnv({ ...BASE, AI_PROVIDER: "badvalue" }),
    (error) => /AI_PROVIDER/.test(error.message) && !/badvalue/.test(error.message),
  );
});

test("IMAP polling is off when IMAP vars are empty", () => {
  const env = getWorkerEnv(BASE);
  assert.equal(env.imapEnabled, false);
  assert.equal(env.imapPort, 993);
  assert.equal(env.imapHost, "");
});

test("complete IMAP env enables polling", () => {
  const env = getWorkerEnv({
    ...BASE,
    IMAP_HOST: "imap.example.com",
    IMAP_PORT: "1993",
    IMAP_USER: "owner@example.com",
    IMAP_PASSWORD: "app-password-test",
  });
  assert.equal(env.imapEnabled, true);
  assert.equal(env.imapPort, 1993);
  assert.equal(env.imapHost, "imap.example.com");
});

test("partial IMAP env fails with names only and no password leak", () => {
  assert.throws(
    () => getWorkerEnv({ ...BASE, IMAP_USER: "owner@example.com", IMAP_PASSWORD: "app-secret-value" }),
    (error) => /IMAP_HOST/.test(error.message) && !/app-secret-value/.test(error.message),
  );
  assert.throws(
    () => getWorkerEnv({ ...BASE, IMAP_HOST: "imap.example.com", IMAP_PORT: "forty" }),
    /IMAP_PORT/,
  );
});

test("bad boolean, bad URLs and missing MAIL_FROM are named", () => {
  assert.throws(() => getWorkerEnv({ ...BASE, MAIL_TEST_MODE: "maybe" }), /MAIL_TEST_MODE/);
  assert.throws(
    () => getWorkerEnv({ ...BASE, DATABASE_URL: "mysql://x", REDIS_URL: "http://x", MAIL_FROM: "" }),
    (error) =>
      /DATABASE_URL/.test(error.message) &&
      /REDIS_URL/.test(error.message) &&
      /MAIL_FROM/.test(error.message) &&
      !/mysql:\/\//.test(error.message),
  );
});
