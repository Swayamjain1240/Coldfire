// Shared constants. Keep values in sync with docs and the DB schema.

export const ROLES = Object.freeze({
  USER: "USER",
  ADMIN: "ADMIN",
});

// Defaults from the design: slow and safe.
export const SAFETY_DEFAULTS = Object.freeze({
  DAILY_LIMIT: 25,
  WARMUP_DAILY_LIMIT: 10,
  HOURLY_LIMIT: 30,
  GAP_MIN_SECONDS: 120,
  GAP_MAX_SECONDS: 300,
  PER_DOMAIN_GAP_SECONDS: 60,
  PAUSE_BOUNCE_RATE: 0.02,
  PAUSE_COMPLAINT_RATE: 0.001,
});

// Queue and worker policy.
// BullMQ 6 does not allow ':' in queue names. Redis keys use bull:q-send:*.
export const SEND_QUEUE_NAME = "q-send";
export const SEND_MAX_ATTEMPTS = 4;
// BullMQ 6 does not allow ':' in queue names. Redis keys use bull:q-generate:*.
export const GENERATE_QUEUE_NAME = "q-generate";
// BullMQ 6 does not allow ':' in queue names. Redis keys use bull:q-followup:*.
export const FOLLOWUP_QUEUE_NAME = "q-followup";
export const FOLLOWUP_DELAY_DAYS = 4;

export const LIMITS = Object.freeze({
  PASSWORD_MIN: 8,
  PASSWORD_MAX: 128,
  NAME_MAX: 80,
  CAMPAIGN_NAME_MAX: 100,
  PAGE_SIZE_DEFAULT: 20,
  PAGE_SIZE_MAX: 100,
  MAX_IMPORT_ROWS: 5000,
  RESUME_MAX_BYTES: 2 * 1024 * 1024,
});

export const SESSION_COOKIE = "coldfire_session";
export const CSRF_COOKIE = "coldfire_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export const REPLY_LABELS = Object.freeze({
  INTERESTED: "INTERESTED",
  NOT_NOW: "NOT_NOW",
  NO: "NO",
  AUTO_REPLY: "AUTO_REPLY",
  UNCLEAR: "UNCLEAR",
});
