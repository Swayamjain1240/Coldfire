import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "./password.js";

test("password is stored as argon2id hash and verifies", async () => {
  const stored = await hashPassword("goodpass1");
  assert.match(stored, /^\$argon2id\$/);
  assert.equal(stored.includes("goodpass1"), false);
  assert.equal(await verifyPassword(stored, "goodpass1"), true);
  assert.equal(await verifyPassword(stored, "wrongpass1"), false);
});

test("garbage hash never verifies", async () => {
  assert.equal(await verifyPassword("not-a-hash", "goodpass1"), false);
});
