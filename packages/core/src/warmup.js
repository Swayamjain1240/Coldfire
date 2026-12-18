import { SAFETY_DEFAULTS } from "./constants.js";

// Warm-up ramp. Pure rules, no DB or clock calls.
// Day 1: 10 mails/day. Each full day adds 10, up to the campaign daily limit (max 50).
// The cap holds at the day 1 value when the bounce rate is over 2%.
// The campaign also auto-pauses at that point.

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WARMUP_START_DAILY = SAFETY_DEFAULTS.WARMUP_DAILY_LIMIT;
export const WARMUP_DAILY_STEP = 10;
export const WARMUP_MAX_DAY = 5;

export function warmupDayNumber(warmupStartedAt, nowMs = Date.now()) {
  if (!warmupStartedAt) return 1;
  const start = new Date(warmupStartedAt).getTime();
  const now = Number(nowMs);
  if (!Number.isFinite(start) || !Number.isFinite(now) || now < start) return 1;
  return Math.min(WARMUP_MAX_DAY, Math.floor((now - start) / DAY_MS) + 1);
}

export function warmupDailyLimit({
  day = 1,
  dailyLimit = SAFETY_DEFAULTS.DAILY_LIMIT,
  bounceRate = 0,
} = {}) {
  const target = Math.min(
    50,
    Math.max(1, Math.trunc(Number(dailyLimit) || SAFETY_DEFAULTS.DAILY_LIMIT)),
  );
  const dayNum = Math.min(WARMUP_MAX_DAY, Math.max(1, Math.trunc(Number(day) || 1)));
  if (Number(bounceRate) > SAFETY_DEFAULTS.PAUSE_BOUNCE_RATE) {
    return Math.min(target, WARMUP_START_DAILY);
  }
  const ramp = WARMUP_START_DAILY + WARMUP_DAILY_STEP * (dayNum - 1);
  return Math.min(target, ramp);
}
