import path from "node:path";
import { fileURLToPath } from "node:url";

// Worker env validation. Fails fast with names only, never values.
// Safety default: test mode is ON when MAIL_TEST_MODE is missing.

function parseBool(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const v = String(value).trim().toLowerCase();
  if (["true", "1", "yes"].includes(v)) return true;
  if (["false", "0", "no"].includes(v)) return false;
  return null;
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function defaultOutboxDir() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..", ".data", "outbox");
}

export function getWorkerEnv(source = process.env) {
  const problems = [];

  const databaseUrl = (source.DATABASE_URL ?? "").trim();
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    problems.push("DATABASE_URL (must start with postgresql://)");
  }

  const redisUrl = (source.REDIS_URL ?? "").trim();
  if (!/^rediss?:\/\//.test(redisUrl)) {
    problems.push("REDIS_URL (must start with redis:// or rediss://)");
  }

  const testMode = parseBool(source.MAIL_TEST_MODE, true);
  if (testMode === null) {
    problems.push("MAIL_TEST_MODE (must be true or false)");
  }

  const testInbox = (source.TEST_INBOX ?? "").trim().toLowerCase();
  const resendApiKey = (source.RESEND_API_KEY ?? "").trim();
  const mailFrom = (source.MAIL_FROM ?? "").trim();
  if (!mailFrom) {
    problems.push("MAIL_FROM (required)");
  }

  if (testMode === true && !isEmail(testInbox)) {
    problems.push("TEST_INBOX (valid test inbox address, required while MAIL_TEST_MODE=true)");
  }
  if (testMode === false && !resendApiKey) {
    problems.push("RESEND_API_KEY (required when MAIL_TEST_MODE=false)");
  }

  // AI writer: no API key means the local offline writer. No network call.
  const aiProvider = (source.AI_PROVIDER ?? "openai").trim().toLowerCase() || "openai";
  if (!["openai", "offline"].includes(aiProvider)) {
    problems.push("AI_PROVIDER (must be openai or offline)");
  }
  const aiApiKey = (source.AI_API_KEY ?? "").trim();
  const aiModel = (source.AI_MODEL ?? "").trim();
  if (aiProvider === "openai" && aiApiKey && !aiModel) {
    problems.push("AI_MODEL (required when AI_API_KEY is set)");
  }
  const aiMode = aiProvider === "openai" && aiApiKey ? "openai" : "offline";

  // Reply polling (worker only). Empty IMAP vars mean polling is off, not an error.
  const imapHost = (source.IMAP_HOST ?? "").trim();
  const imapUser = (source.IMAP_USER ?? "").trim();
  const imapPassword = (source.IMAP_PASSWORD ?? "").trim();
  const imapPortRaw = (source.IMAP_PORT ?? "993").trim() || "993";
  const imapPort = Number(imapPortRaw);
  if (!Number.isInteger(imapPort) || imapPort < 1 || imapPort > 65535) {
    problems.push("IMAP_PORT (must be a whole number 1-65535)");
  }
  const imapAny = Boolean(imapHost || imapUser || imapPassword);
  if (imapAny) {
    if (!imapHost) problems.push("IMAP_HOST (required when IMAP_USER or IMAP_PASSWORD is set)");
    if (!imapUser) problems.push("IMAP_USER (required when IMAP_HOST or IMAP_PASSWORD is set)");
    if (!imapPassword) problems.push("IMAP_PASSWORD (required when IMAP_HOST or IMAP_USER is set)");
  }
  const imapEnabled = Boolean(imapHost && imapUser && imapPassword);

  if (problems.length > 0) {
    throw new Error(`Invalid worker environment. Fix these in .env: ${problems.join(", ")}`);
  }

  // Capture transport (private local outbox) is used in test mode without a provider key.
  // With a Resend key, test mode still sends only to TEST_INBOX.
  const mailTransport = testMode && !resendApiKey ? "capture" : "resend";
  const outboxDir =
    (source.MAIL_OUTBOX_DIR ?? "").trim() || defaultOutboxDir();

  return Object.freeze({
    databaseUrl,
    redisUrl,
    testMode,
    testInbox,
    mailFrom,
    resendApiKey,
    mailTransport,
    outboxDir,
    aiProvider,
    aiApiKey,
    aiModel,
    aiMode,
    imapHost,
    imapPort,
    imapUser,
    imapPassword,
    imapEnabled,
  });
}
