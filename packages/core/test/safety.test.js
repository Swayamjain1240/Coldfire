import test from "node:test";
import assert from "node:assert/strict";
import {
  PAUSE_REASONS,
  RETRY_BACKOFF_MS,
  SEND_GATE_REASONS,
  applyTestMode,
  computeSendGate,
  effectiveDailyLimit,
  nextDayStartMs,
  nextHourStartMs,
  randomGapMs,
  recipientDomain,
  retryDelayMs,
  shouldPauseCampaign,
  utcDatePart,
  utcHourPart,
} from "../src/safety.js";
import { buildTestMail, firstNameOf } from "../src/templates.js";

const NOW = Date.UTC(2026, 11, 15, 10, 30, 0); // 2026-12-15 10:30 UTC

test("warm-up caps the daily limit at 10", () => {
  assert.equal(effectiveDailyLimit({ dailyLimit: 25, warmup: true }), 10);
  assert.equal(effectiveDailyLimit({ dailyLimit: 5, warmup: true }), 5);
  assert.equal(effectiveDailyLimit({ dailyLimit: 25, warmup: false }), 25);
  assert.equal(effectiveDailyLimit({ dailyLimit: 500, warmup: false }), 50);
  assert.equal(effectiveDailyLimit({}), 25);
});

test("recipientDomain and UTC key parts", () => {
  assert.equal(recipientDomain("HR@Acme.COM"), "acme.com");
  assert.equal(recipientDomain("bad"), "");
  assert.equal(utcDatePart(NOW), "2026-12-15");
  assert.equal(utcHourPart(NOW), "2026-12-15-10");
});

test("random gap stays inside the campaign range and is deterministic with rng", () => {
  const campaign = { gapMinSeconds: 120, gapMaxSeconds: 300 };
  assert.equal(randomGapMs(campaign, () => 0), 120000);
  assert.equal(randomGapMs(campaign, () => 0.9999), 300000);
  const mid = randomGapMs(campaign, () => 0.5);
  assert.ok(mid >= 120000 && mid <= 300000);
});

test("gate allows a send when all limits pass", () => {
  const gate = computeSendGate({
    campaign: { dailyLimit: 25, warmup: false },
    now: NOW,
    dailyCount: 3,
    hourlyCount: 2,
    domainAvailableInMs: 0,
    nextSendAtMs: 0,
  });
  assert.deepEqual(gate, { allowed: true, reason: SEND_GATE_REASONS.OK, delayMs: 0 });
});

test("daily cap delays to the next UTC day, and warm-up lower cap applies", () => {
  const gate = computeSendGate({
    campaign: { dailyLimit: 25, warmup: true },
    now: NOW,
    dailyCount: 10,
  });
  assert.equal(gate.allowed, false);
  assert.equal(gate.reason, SEND_GATE_REASONS.DAILY_LIMIT);
  assert.equal(gate.delayMs, nextDayStartMs(NOW) - NOW);
  assert.equal(nextDayStartMs(NOW), Date.UTC(2026, 11, 16, 0, 0, 0));
});

test("hourly cap delays to the next hour", () => {
  const gate = computeSendGate({
    campaign: { dailyLimit: 25, warmup: false },
    now: NOW,
    dailyCount: 1,
    hourlyCount: 30,
  });
  assert.equal(gate.allowed, false);
  assert.equal(gate.reason, SEND_GATE_REASONS.HOURLY_LIMIT);
  assert.equal(gate.delayMs, nextHourStartMs(NOW) - NOW);
  assert.equal(gate.delayMs, 30 * 60 * 1000);
});

test("same-domain lock delays by the time left", () => {
  const gate = computeSendGate({
    campaign: { dailyLimit: 25, warmup: false },
    now: NOW,
    domainAvailableInMs: 42000,
  });
  assert.equal(gate.allowed, false);
  assert.equal(gate.reason, SEND_GATE_REASONS.DOMAIN_GAP);
  assert.equal(gate.delayMs, 42000);
});

test("random send gap delays by the time left", () => {
  const gate = computeSendGate({
    campaign: { dailyLimit: 25, warmup: false },
    now: NOW,
    nextSendAtMs: NOW + 90000,
  });
  assert.equal(gate.allowed, false);
  assert.equal(gate.reason, SEND_GATE_REASONS.SEND_GAP);
  assert.equal(gate.delayMs, 90000);
});

test("daily cap is checked before domain and gap", () => {
  const gate = computeSendGate({
    campaign: { dailyLimit: 5, warmup: false },
    now: NOW,
    dailyCount: 5,
    domainAvailableInMs: 5000,
    nextSendAtMs: NOW + 5000,
  });
  assert.equal(gate.reason, SEND_GATE_REASONS.DAILY_LIMIT);
});

test("pause thresholds: strict over 2% bounce and over 0.1% complaint", () => {
  assert.deepEqual(shouldPauseCampaign({ sent: 0, bounced: 0, complained: 0 }).pause, false);
  assert.equal(shouldPauseCampaign({ sent: 100, bounced: 2, complained: 0 }).pause, false);
  const bounce = shouldPauseCampaign({ sent: 100, bounced: 3, complained: 0 });
  assert.equal(bounce.pause, true);
  assert.equal(bounce.reason, PAUSE_REASONS.BOUNCE_RATE);
  assert.equal(shouldPauseCampaign({ sent: 1000, bounced: 0, complained: 1 }).pause, false);
  const complaint = shouldPauseCampaign({ sent: 1000, bounced: 0, complained: 2 });
  assert.equal(complaint.pause, true);
  assert.equal(complaint.reason, PAUSE_REASONS.COMPLAINT_RATE);
});

test("retry backoff is 5 min, 30 min, then 2 h and stays at 2 h", () => {
  assert.deepEqual([...RETRY_BACKOFF_MS], [300000, 1800000, 7200000]);
  assert.equal(retryDelayMs(1), 300000);
  assert.equal(retryDelayMs(2), 1800000);
  assert.equal(retryDelayMs(3), 7200000);
  assert.equal(retryDelayMs(9), 7200000);
});

test("applyTestMode rewrites recipient, subject and adds a note", () => {
  const mail = applyTestMode(
    { from: "Asha <asha@example.com>", to: "HR@Acme.com", subject: "Hello", text: "Body" },
    { testMode: true, testInbox: "Test@Inbox.com" },
  );
  assert.equal(mail.to, "test@inbox.com");
  assert.equal(mail.originalTo, "hr@acme.com");
  assert.equal(mail.subject, "[TEST] Hello");
  assert.equal(mail.text, "[Test mail. Real recipient: hr@acme.com]\n\nBody");
  assert.equal(mail.redirected, true);
});

test("applyTestMode is a pass-through when off and throws without an inbox", () => {
  const live = applyTestMode(
    { from: "a@b.com", to: "hr@acme.com", subject: "Hello", text: "Body" },
    { testMode: false },
  );
  assert.equal(live.to, "hr@acme.com");
  assert.equal(live.subject, "Hello");
  assert.equal(live.redirected, false);
  assert.throws(
    () => applyTestMode({ to: "hr@acme.com", subject: "s", text: "t" }, { testMode: true, testInbox: "" }),
    /TEST_INBOX/,
  );
});

test("buildTestMail uses the contact first name and legal footer", () => {
  assert.equal(firstNameOf("Asha Rao"), "Asha");
  const mail = buildTestMail({
    profile: {
      fullName: "Asha Rao",
      introText: "I build fast web apps.",
      postalAddress: "12 MG Road, Pune",
      optOutLine: "Reply STOP to opt out.",
    },
    contact: { name: "Priya Sharma", email: "priya@acme.com" },
  });
  assert.equal(mail.subject, "Quick intro");
  assert.ok(mail.text.startsWith("Hi Priya,"));
  assert.ok(mail.text.includes("I build fast web apps."));
  assert.ok(mail.text.includes("12 MG Road, Pune"));
  assert.ok(mail.text.includes("Reply STOP to opt out."));

  const noName = buildTestMail({ profile: { fullName: "A", introText: "x", postalAddress: "y" }, contact: {} });
  assert.ok(noName.text.startsWith("Hi there,"));
});
