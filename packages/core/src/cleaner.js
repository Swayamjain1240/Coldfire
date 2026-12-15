import { LIMITS } from "./constants.js";
import { normalizeEmail } from "./validators.js";
import { toEmailSet } from "./suppression.js";

// Pure list cleaner. It takes pasted text and returns accepted contacts
// plus removed rows with a reason. No DB calls.

export const REMOVE_REASONS = Object.freeze({
  INVALID: "INVALID",
  DUPLICATE: "DUPLICATE",
  SUPPRESSED: "SUPPRESSED",
  ROLE_ADDRESS: "ROLE_ADDRESS",
});

// Generic inboxes that never reach a person.
// HR and hiring inboxes (hr@, careers@, jobs@, recruiting@) stay allowed: they are the target.
export const ROLE_LOCAL_PARTS = new Set([
  "abuse",
  "accounts",
  "admin",
  "administrator",
  "billing",
  "contact",
  "hello",
  "info",
  "legal",
  "marketing",
  "media",
  "no-reply",
  "noreply",
  "office",
  "postmaster",
  "press",
  "privacy",
  "sales",
  "security",
  "support",
  "team",
  "webmaster",
]);

const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export function isValidEmail(value) {
  const email = normalizeEmail(value);
  if (!email || email.length > 254) return false;
  const local = email.split("@")[0] ?? "";
  if (local.length > 64) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  return EMAIL_RE.test(email);
}

export function isRoleAddress(email) {
  const local = normalizeEmail(email).split("@")[0] ?? "";
  return ROLE_LOCAL_PARTS.has(local);
}

function stripQuotes(value) {
  return String(value ?? "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function cleanField(value, max = 100) {
  return stripQuotes(String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " "))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function splitCells(line) {
  return line.split(/\t|\||;|,/).map((cell) => stripQuotes(cell));
}

// One row can be:
//   email
//   email, name, company        (also | ; tab)
//   name, email, company        (the email cell can be anywhere)
//   Name <email>
export function parseImportLine(raw) {
  const line = String(raw ?? "").trim();
  if (!line) return null;

  const angle = line.match(/^(.*?)<([^<>]+)>\s*$/);
  if (angle) {
    return { email: normalizeEmail(angle[2]).slice(0, 254), name: cleanField(angle[1]), company: "" };
  }

  const cells = splitCells(line);
  let emailIndex = cells.findIndex((cell) => cell.includes("@"));
  if (emailIndex === -1) emailIndex = 0;

  const email = normalizeEmail(cells[emailIndex] ?? "").slice(0, 254);
  const rest = cells
    .filter((_, index) => index !== emailIndex)
    .map((cell) => cleanField(cell))
    .filter(Boolean);

  return { email, name: rest[0] ?? "", company: rest[1] ?? "" };
}

// Clean pasted text. Returns:
//   total      rows processed (cap: maxRows)
//   overLimit  rows above maxRows, not processed
//   accepted   [{ email, name, company }]
//   removed    [{ line, reason, email, raw }]
//   counts     { accepted, removed, byReason }
export function cleanImport(text, { suppressed, existing, maxRows = LIMITS.MAX_IMPORT_ROWS } = {}) {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const overLimit = Math.max(0, lines.length - maxRows);
  const rows = lines.slice(0, maxRows);
  const suppressedSet = toEmailSet(suppressed);
  const existingSet = toEmailSet(existing);
  const seen = new Set();

  const accepted = [];
  const removed = [];

  for (let index = 0; index < rows.length; index += 1) {
    const raw = rows[index].slice(0, 300);
    const parsed = parseImportLine(rows[index]);
    const line = index + 1;
    if (!parsed) continue;

    if (!isValidEmail(parsed.email)) {
      removed.push({ line, raw, email: parsed.email, reason: REMOVE_REASONS.INVALID });
      continue;
    }

    const email = parsed.email;
    if (seen.has(email) || existingSet.has(email)) {
      removed.push({ line, raw, email, reason: REMOVE_REASONS.DUPLICATE });
      continue;
    }
    seen.add(email);

    if (suppressedSet.has(email)) {
      removed.push({ line, raw, email, reason: REMOVE_REASONS.SUPPRESSED });
      continue;
    }

    if (isRoleAddress(email)) {
      removed.push({ line, raw, email, reason: REMOVE_REASONS.ROLE_ADDRESS });
      continue;
    }

    accepted.push({ email, name: parsed.name || null, company: parsed.company || null });
  }

  const byReason = {
    INVALID: 0,
    DUPLICATE: 0,
    SUPPRESSED: 0,
    ROLE_ADDRESS: 0,
  };
  for (const row of removed) byReason[row.reason] += 1;

  return {
    total: rows.length,
    overLimit,
    accepted,
    removed,
    counts: {
      accepted: accepted.length,
      removed: removed.length,
      byReason,
    },
  };
}

function csvCell(value) {
  let text = String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .trim();
  // Stop spreadsheet formulas.
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

// CSV for the removed rows. Safe to open in a spreadsheet.
export function badRowsToCsv(removed) {
  const header = "line,reason,email,raw";
  const rows = (removed ?? []).map((row) =>
    [row.line, row.reason, row.email ?? "", row.raw ?? ""].map(csvCell).join(","),
  );
  return [header, ...rows].join("\n") + "\n";
}
