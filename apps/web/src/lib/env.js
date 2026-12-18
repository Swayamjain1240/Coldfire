// Server-side env validation. Fails fast with names only, never values.

const PLACEHOLDER_SECRETS = new Set([
  "replace_with_64_hex_chars",
  "replace_with_base64_32_bytes",
]);

let cached = null;

export function getEnv() {
  if (cached) return cached;

  const nodeEnv = process.env.NODE_ENV ?? "development";
  const isProd = nodeEnv === "production";
  const problems = [];

  const appUrlRaw = (process.env.APP_URL ?? "").trim();
  let appOrigin = "";
  try {
    const parsed = new URL(appUrlRaw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("bad protocol");
    }
    if (isProd && parsed.protocol !== "https:") {
      problems.push("APP_URL (must be https in production)");
    }
    appOrigin = parsed.origin;
  } catch {
    problems.push("APP_URL (must be a valid http or https URL)");
  }

  const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    problems.push("DATABASE_URL (must start with postgresql://)");
  }

  const sessionSecret = process.env.SESSION_SECRET ?? "";
  if (sessionSecret.length < 32 || PLACEHOLDER_SECRETS.has(sessionSecret)) {
    problems.push("SESSION_SECRET (at least 32 random characters)");
  }

  const redisUrl = (process.env.REDIS_URL ?? "").trim();
  if (redisUrl && !/^rediss?:\/\//.test(redisUrl)) {
    problems.push("REDIS_URL (must start with redis:// or rediss://)");
  }
  if (isProd && !redisUrl) {
    problems.push("REDIS_URL (required in production for rate limiting)");
  }

  if (problems.length > 0) {
    throw new Error(
      `Invalid environment configuration. Fix these in .env: ${problems.join(", ")}`,
    );
  }

  // Safety default: test mode is ON unless MAIL_TEST_MODE is clearly false.
  const mailTestModeRaw = (process.env.MAIL_TEST_MODE ?? "true").trim().toLowerCase();
  const mailTestMode = !["false", "0", "no"].includes(mailTestModeRaw);

  // Optional until the webhook is used. Never fail boot for it.
  const emailWebhookSecret = (process.env.EMAIL_WEBHOOK_SECRET ?? "").trim();

  // Sender address for the DNS gate screen and the live send gate. Not a secret.
  const mailFrom = (process.env.MAIL_FROM ?? "").trim();
  const dkimSelectorRaw = (process.env.DNS_DKIM_SELECTOR ?? "resend").trim().toLowerCase() || "resend";
  if (!/^[a-z0-9-]{1,63}$/.test(dkimSelectorRaw)) {
    problems.push("DNS_DKIM_SELECTOR (use letters, numbers and dashes only)");
  }
  const dkimSelector = /^[a-z0-9-]{1,63}$/.test(dkimSelectorRaw) ? dkimSelectorRaw : "resend";

  if (problems.length > 0) {
    throw new Error(
      `Invalid environment configuration. Fix these in .env: ${problems.join(", ")}`,
    );
  }

  cached = Object.freeze({
    nodeEnv,
    isProd,
    appUrl: appUrlRaw.replace(/\/$/, ""),
    appOrigin,
    databaseUrl,
    redisUrl,
    sessionSecret,
    mailTestMode,
    emailWebhookSecret,
    mailFrom,
    dkimSelector,
  });
  return cached;
}

// For tests only.
export function resetEnvCache() {
  cached = null;
}
