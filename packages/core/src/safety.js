import { SAFETY_DEFAULTS } from "./constants.js";
import { normalizeEmail } from "./validators.js";
import { warmupDailyLimit } from "./warmup.js";

// Pure safety rules for sending. No DB or Redis calls here.
// Slow and safe: daily cap, warm-up cap, hourly cap, random gap, per-domain gap,
// pause thresholds and retry backoff.

export const SEND_GATE_REASONS = Object.freeze({
  OK: "OK",
  DAILY_LIMIT: "DAILY_LIMIT",
  HOURLY_LIMIT: "HOURLY_LIMIT",
  DOMAIN_GAP: "DOMAIN_GAP",
  SEND_GAP: "SEND_GAP",
});

export const PAUSE_REASONS = Object.freeze({
  BOUNCE_RATE: "BOUNCE_RATE",
  COMPLAINT_RATE: "COMPLAINT_RATE",
});

// Provider 429 and 5xx: wait 5 min, 30 min, then 2 h.
export const RETRY_BACKOFF_MS = Object.freeze([5 * 60 * 1000, 30 * 60 * 1000, 2 * 60 * 60 * 1000]);

const DAILY_LIMIT_MAX = 50;

function toInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

// Warm-up caps the daily limit. Day 1 is 10/day, then +10/day up to the campaign limit.
// Without warmupDay (old callers), warm-up holds at the day 1 cap of 10.
export function effectiveDailyLimit(campaign, options = {}) {
  const limit = clamp(toInt(campaign?.dailyLimit, SAFETY_DEFAULTS.DAILY_LIMIT), 1, DAILY_LIMIT_MAX);
  if (campaign?.warmup) {
    const warmupDay = Number(options?.warmupDay);
    if (Number.isFinite(warmupDay) && warmupDay > 0) {
      return Math.min(
        limit,
        warmupDailyLimit({ day: warmupDay, dailyLimit: limit, bounceRate: options?.bounceRate ?? 0 }),
      );
    }
    return Math.min(limit, SAFETY_DEFAULTS.WARMUP_DAILY_LIMIT);
  }
  return limit;
}

export function recipientDomain(email) {
  const value = normalizeEmail(email);
  const at = value.lastIndexOf("@");
  if (at <= 0 || at >= value.length - 1) return "";
  return value.slice(at + 1);
}

// UTC date part for Redis keys: YYYY-MM-DD.
export function utcDatePart(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

// UTC hour part for Redis keys: YYYY-MM-DD-HH.
export function utcHourPart(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 13).replace("T", "-");
}

export function nextDayStartMs(nowMs) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export function nextHourStartMs(nowMs) {
  return Math.floor(nowMs / 3600000) * 3600000 + 3600000;
}

// Random gap between two mails in the same campaign, in milliseconds.
export function randomGapMs(campaign, rng = Math.random) {
  const min = clamp(toInt(campaign?.gapMinSeconds, SAFETY_DEFAULTS.GAP_MIN_SECONDS), 60, 900);
  const max = clamp(toInt(campaign?.gapMaxSeconds, SAFETY_DEFAULTS.GAP_MAX_SECONDS), min, 1800);
  const r = clamp(Number(rng()) || 0, 0, 0.999999);
  return (min + Math.floor(r * (max - min + 1))) * 1000;
}

// Decide if a mail can go out now. If not, return how long to wait.
// Order: daily cap, hourly cap, same-domain gap, random send gap.
export function computeSendGate({
  campaign,
  now,
  dailyCount = 0,
  hourlyCount = 0,
  domainAvailableInMs = 0,
  nextSendAtMs = 0,
  warmupDay = null,
  bounceRate = 0,
} = {}) {
  const nowMs = Number(now);

  if (dailyCount >= effectiveDailyLimit(campaign, { warmupDay, bounceRate })) {
    return {
      allowed: false,
      reason: SEND_GATE_REASONS.DAILY_LIMIT,
      delayMs: Math.max(1, nextDayStartMs(nowMs) - nowMs),
    };
  }

  if (hourlyCount >= SAFETY_DEFAULTS.HOURLY_LIMIT) {
    return {
      allowed: false,
      reason: SEND_GATE_REASONS.HOURLY_LIMIT,
      delayMs: Math.max(1, nextHourStartMs(nowMs) - nowMs),
    };
  }

  if (domainAvailableInMs > 0) {
    return {
      allowed: false,
      reason: SEND_GATE_REASONS.DOMAIN_GAP,
      delayMs: Math.max(1, Math.ceil(domainAvailableInMs)),
    };
  }

  if (nextSendAtMs > nowMs) {
    return {
      allowed: false,
      reason: SEND_GATE_REASONS.SEND_GAP,
      delayMs: Math.max(1, Math.ceil(nextSendAtMs - nowMs)),
    };
  }

  return { allowed: true, reason: SEND_GATE_REASONS.OK, delayMs: 0 };
}

// Pause a campaign when bounce is over 2% or complaint is over 0.1% of sent.
export function shouldPauseCampaign({ sent = 0, bounced = 0, complained = 0 } = {}) {
  const sentCount = Math.max(0, toInt(sent, 0));
  const bouncedCount = Math.max(0, toInt(bounced, 0));
  const complainedCount = Math.max(0, toInt(complained, 0));
  if (sentCount === 0) {
    return { pause: false, reason: null, bounceRate: 0, complaintRate: 0 };
  }
  const bounceRate = bouncedCount / sentCount;
  const complaintRate = complainedCount / sentCount;
  if (complaintRate > SAFETY_DEFAULTS.PAUSE_COMPLAINT_RATE) {
    return { pause: true, reason: PAUSE_REASONS.COMPLAINT_RATE, bounceRate, complaintRate };
  }
  if (bounceRate > SAFETY_DEFAULTS.PAUSE_BOUNCE_RATE) {
    return { pause: true, reason: PAUSE_REASONS.BOUNCE_RATE, bounceRate, complaintRate };
  }
  return { pause: false, reason: null, bounceRate, complaintRate };
}

// Delay before the next retry, based on the number of failed attempts (1-based).
export function retryDelayMs(attemptsMade) {
  const index = clamp(toInt(attemptsMade, 1) - 1, 0, RETRY_BACKOFF_MS.length - 1);
  return RETRY_BACKOFF_MS[index];
}

// Test mode: every recipient becomes TEST_INBOX. The real address goes in the text.
export function applyTestMode(mail, { testMode = true, testInbox = "" } = {}) {
  const from = String(mail?.from ?? "");
  const to = normalizeEmail(mail?.to);
  const subject = String(mail?.subject ?? "");
  const text = String(mail?.text ?? "");

  if (!testMode) {
    return { from, to, subject, text, originalTo: to, redirected: false };
  }

  const inbox = normalizeEmail(testInbox);
  if (!inbox) {
    throw new Error("TEST_INBOX is required when test mode is on.");
  }

  return {
    from,
    to: inbox,
    subject: `[TEST] ${subject}`,
    text: `[Test mail. Real recipient: ${to}]\n\n${text}`,
    originalTo: to,
    redirected: true,
  };
}
