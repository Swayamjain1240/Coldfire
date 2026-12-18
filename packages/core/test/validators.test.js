import test from "node:test";
import assert from "node:assert/strict";
import {
  signupSchema,
  signinSchema,
  emailSchema,
  passwordSchema,
  paginationSchema,
  deleteAccountSchema,
  parseInput,
} from "../src/validators.js";

test("email is trimmed and lowercased", () => {
  assert.equal(emailSchema.parse("  HR@Example.COM "), "hr@example.com");
});

test("bad emails are rejected", () => {
  for (const bad of ["", "plain", "a@b", "a b@c.com", "x@y..com"]) {
    assert.equal(emailSchema.safeParse(bad).success, false, `should reject: ${JSON.stringify(bad)}`);
  }
});

test("pasted email with spaces or newline is cleaned", () => {
  assert.equal(emailSchema.parse(" a@b.com\n"), "a@b.com");
});

test("password needs 8+ chars, a letter and a number", () => {
  assert.equal(passwordSchema.safeParse("short1a").success, false);
  assert.equal(passwordSchema.safeParse("alllettersonly").success, false);
  assert.equal(passwordSchema.safeParse("1234567890").success, false);
  assert.equal(passwordSchema.safeParse("goodpass1").success, true);
});

test("signup rejects extra fields and normalizes email", () => {
  const result = parseInput(signupSchema, {
    name: " Asha Rao ",
    email: " Asha@Example.com ",
    password: "goodpass1",
  });
  assert.equal(result.fields, null);
  assert.equal(result.data.email, "asha@example.com");
  assert.equal(result.data.name, "Asha Rao");

  const extra = parseInput(signupSchema, {
    name: "Asha",
    email: "asha@example.com",
    password: "goodpass1",
    role: "ADMIN",
  });
  assert.ok(extra.fields, "extra field must fail");
});

test("parseInput returns a field map for errors", () => {
  const result = parseInput(signinSchema, { email: "nope", password: "" });
  assert.equal(result.data, null);
  assert.ok(result.fields.email);
  assert.ok(result.fields.password);
});

test("pagination caps page size", () => {
  assert.equal(paginationSchema.safeParse({ limit: 500 }).success, false);
  assert.equal(paginationSchema.parse({}).limit, 20);
});

test("account delete needs exact DELETE confirm, a password and no extra fields", () => {
  const good = parseInput(deleteAccountSchema, { confirm: "DELETE", password: "goodpass1" });
  assert.equal(good.fields, null);
  assert.equal(good.data.confirm, "DELETE");

  for (const body of [
    { confirm: "delete", password: "goodpass1" },
    { confirm: "DELETE", password: "" },
    { confirm: "DELETE" },
    { confirm: "DELETE", password: "goodpass1", userId: "other" },
  ]) {
    const result = parseInput(deleteAccountSchema, body);
    assert.equal(result.data, null, `should reject: ${JSON.stringify(body)}`);
    assert.ok(result.fields);
  }
});
