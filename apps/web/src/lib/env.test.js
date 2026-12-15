import test from "node:test";
import assert from "node:assert/strict";
import { getEnv, resetEnvCache } from "./env.js";

const VALID = {
  NODE_ENV: "development",
  APP_URL: "http://127.0.0.1:3000",
  DATABASE_URL: "postgresql://user:pass@localhost:5433/coldfire",
  SESSION_SECRET: "a".repeat(64),
  REDIS_URL: "redis://localhost:6379",
};

function setEnv(overrides = {}) {
  const next = { ...VALID, ...overrides };
  for (const key of Object.keys(VALID)) {
    if (next[key] === undefined) delete process.env[key];
    else process.env[key] = next[key];
  }
  resetEnvCache();
}

test("valid development env passes and exposes origin", () => {
  setEnv();
  const env = getEnv();
  assert.equal(env.isProd, false);
  assert.equal(env.appOrigin, "http://127.0.0.1:3000");
});

test("missing or bad vars are named in the error, values are not printed", () => {
  setEnv({ APP_URL: "", DATABASE_URL: "mysql://x", SESSION_SECRET: "short" });
  assert.throws(
    () => getEnv(),
    (err) =>
      /APP_URL/.test(err.message) &&
      /DATABASE_URL/.test(err.message) &&
      /SESSION_SECRET/.test(err.message) &&
      !/mysql:\/\//.test(err.message),
  );
});

test("placeholder session secret is rejected", () => {
  setEnv({ SESSION_SECRET: "replace_with_64_hex_chars" });
  assert.throws(() => getEnv(), /SESSION_SECRET/);
});

test("production requires https APP_URL and REDIS_URL", () => {
  setEnv({ NODE_ENV: "production", APP_URL: "http://coldfire.example", REDIS_URL: undefined });
  assert.throws(
    () => getEnv(),
    (err) => /https in production/.test(err.message) && /REDIS_URL/.test(err.message),
  );
});
