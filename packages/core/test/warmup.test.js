import test from "node:test";
import assert from "node:assert/strict";
import {
  DAY_MS,
  WARMUP_MAX_DAY,
  warmupDailyLimit,
  warmupDayNumber,
} from "../src/warmup.js";
import { SEND_GATE_REASONS, computeSendGate, effectiveDailyLimit } from "../src/safety.js";

const NOW = Date.UTC(2026, 11, 18, 10, 0, 0);

test("warmup day starts at day 1 and grows once per full day", () => {
  assert.equal(warmupDayNumber(null, NOW), 1);
  assert.equal(warmupDayNumber(new Date(NOW), NOW), 1);
  assert.equal(warmupDayNumber(new Date(NOW - DAY_MS + 1000), NOW), 1);
  assert.equal(warmupDayNumber(new Date(NOW - DAY_MS), NOW), 2);
  assert.equal(warmupDayNumber(new Date(NOW - 2 * DAY_MS), NOW), 3);
  assert.equal(warmupDayNumber(new Date(NOW - 30 * DAY_MS), NOW), WARMUP_MAX_DAY);
  assert.equal(warmupDayNumber(new Date(NOW + DAY_MS), NOW), 1);
});

test("warmup cap rises by 10 per day up to the campaign daily limit", () => {
  assert.equal(warmupDailyLimit({ day: 1, dailyLimit: 25 }), 10);
  assert.equal(warmupDailyLimit({ day: 2, dailyLimit: 25 }), 20);
  assert.equal(warmupDailyLimit({ day: 3, dailyLimit: 25 }), 25);
  assert.equal(warmupDailyLimit({ day: 4, dailyLimit: 25 }), 25);
  assert.equal(warmupDailyLimit({ day: 2, dailyLimit: 15 }), 15);
  assert.equal(warmupDailyLimit({ day: 1, dailyLimit: 5 }), 5);
  assert.equal(warmupDailyLimit({ day: 4, dailyLimit: 50 }), 40);
  assert.equal(warmupDailyLimit({ day: 5, dailyLimit: 50 }), 50);
});

test("warmup cap holds at 10 when bounce rate is over 2%", () => {
  assert.equal(warmupDailyLimit({ day: 3, dailyLimit: 25, bounceRate: 0.03 }), 10);
  assert.equal(warmupDailyLimit({ day: 3, dailyLimit: 25, bounceRate: 0.02 }), 25);
});

test("effective daily limit uses the warmup day when given", () => {
  assert.equal(effectiveDailyLimit({ dailyLimit: 25, warmup: true }), 10);
  assert.equal(effectiveDailyLimit({ dailyLimit: 25, warmup: true }, { warmupDay: 2 }), 20);
  assert.equal(effectiveDailyLimit({ dailyLimit: 25, warmup: true }, { warmupDay: 3 }), 25);
  assert.equal(effectiveDailyLimit({ dailyLimit: 25, warmup: true }, { warmupDay: 3, bounceRate: 0.05 }), 10);
  assert.equal(effectiveDailyLimit({ dailyLimit: 25, warmup: false }, { warmupDay: 1 }), 25);
});

test("send gate applies the warmup day cap", () => {
  const day2 = computeSendGate({
    campaign: { dailyLimit: 25, warmup: true },
    now: NOW,
    dailyCount: 10,
    warmupDay: 2,
  });
  assert.equal(day2.allowed, true);
  const day2Full = computeSendGate({
    campaign: { dailyLimit: 25, warmup: true },
    now: NOW,
    dailyCount: 20,
    warmupDay: 2,
  });
  assert.equal(day2Full.allowed, false);
  assert.equal(day2Full.reason, SEND_GATE_REASONS.DAILY_LIMIT);
  const bounceHold = computeSendGate({
    campaign: { dailyLimit: 25, warmup: true },
    now: NOW,
    dailyCount: 10,
    warmupDay: 3,
    bounceRate: 0.03,
  });
  assert.equal(bounceHold.allowed, false);
  assert.equal(bounceHold.reason, SEND_GATE_REASONS.DAILY_LIMIT);
});
