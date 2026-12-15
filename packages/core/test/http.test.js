import test from "node:test";
import assert from "node:assert/strict";
import { ok, fail, ERROR_CODES, statusForCode } from "../src/http.js";

test("ok wraps data with ok: true", async () => {
  const res = ok({ user: { id: "1" } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, data: { user: { id: "1" } } });
  assert.match(res.headers.get("content-type"), /application\/json/);
});

test("fail maps codes to status and hides nothing extra", async () => {
  const res = fail(ERROR_CODES.UNAUTHENTICATED, "Sign in first.");
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), {
    ok: false,
    error: { code: "UNAUTHENTICATED", message: "Sign in first." },
  });
});

test("fail adds field errors only when given", async () => {
  const res = fail(ERROR_CODES.VALIDATION_FAILED, "Check the form.", {
    fields: { email: "Enter a valid email address." },
  });
  assert.deepEqual((await res.json()).error.fields, { email: "Enter a valid email address." });
});

test("status codes match the error table", () => {
  assert.equal(statusForCode("RATE_LIMITED"), 429);
  assert.equal(statusForCode("CSRF_FAILED"), 403);
  assert.equal(statusForCode("INTERNAL"), 500);
  assert.equal(statusForCode("UNKNOWN_CODE"), 500);
});
