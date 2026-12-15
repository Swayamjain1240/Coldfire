import test from "node:test";
import assert from "node:assert/strict";
import { canTransition, assertTransition, isTerminal, MESSAGE_STATES } from "../src/states.js";

test("happy path transitions are allowed", () => {
  const path = ["DRAFT", "APPROVED", "QUEUED", "SENDING", "SENT", "DELIVERED", "OPENED", "REPLIED"];
  for (let i = 0; i < path.length - 1; i++) {
    assert.equal(canTransition(path[i], path[i + 1]), true, `${path[i]} -> ${path[i + 1]}`);
  }
});

test("terminal states do not allow any next state", () => {
  for (const state of ["REPLIED", "STOPPED", "BOUNCED"]) {
    for (const next of Object.values(MESSAGE_STATES)) {
      assert.equal(canTransition(state, next), false, `${state} -> ${next}`);
    }
    assert.equal(isTerminal(state), true);
  }
});

test("cannot send a draft directly and cannot reopen a replied mail", () => {
  assert.equal(canTransition("DRAFT", "SENT"), false);
  assert.equal(canTransition("SENT", "DRAFT"), false);
  assert.equal(canTransition("REPLIED", "QUEUED"), false);
  assert.throws(() => assertTransition("DRAFT", "SENT"), /Invalid message transition/);
});

test("unknown states are rejected", () => {
  assert.equal(canTransition("UNKNOWN", "SENT"), false);
  assert.equal(canTransition("DRAFT", "UNKNOWN"), false);
});
