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
