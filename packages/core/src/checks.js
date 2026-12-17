import crypto from "node:crypto";
import { firstNameOf } from "./templates.js";

// Pure checks for a written outreach mail. No DB, no network.
// Rules: short plain text, real footer, no invented facts or numbers,
// no banned claims (salary, visa), max two links, no copy-paste batches.

export const CHECK_CODES = Object.freeze({
  EMPTY: "EMPTY",
  SUBJECT: "SUBJECT",
  LENGTH: "LENGTH",
  CRLF: "CRLF",
  PLACEHOLDER: "PLACEHOLDER",
  GREETING: "GREETING",
  FOOTER: "FOOTER",
  NUMBER: "NUMBER",
  BANNED_CLAIM: "BANNED_CLAIM",
  LINK: "LINK",
  USED_FACTS: "USED_FACTS",
  SIMILAR: "SIMILAR",
});

export const MAIL_LIMITS = Object.freeze({
  SUBJECT_MIN: 3,
  SUBJECT_MAX: 120,
  BODY_MIN: 60,
  BODY_MAX: 2500,
  MAX_LINKS: 2,
  MAX_USED_FACTS: 10,
  FACT_MAX: 200,
});

const BANNED_CLAIM_RE = /\b(salary|expected ctc|ctc|compensation|visa|sponsorship|guarantee[ds]?|guaranteeing)\b/gi;
const PLACEHOLDER_PATTERNS = [
  /\{\{[^}]*\}\}/,
  /\[(?:name|company|role|position|first ?name|link|url)\]/i,
  /\b(?:undefined|NaN)\b/,
  /\bLorem ipsum\b/i,
  /<(?:name|company|role|position|email)>/i,
];
const SHORTENER_PATTERNS = [
  /(?:^|[/.])bit\.ly\b/i,
  /tinyurl\.com/i,
  /(?:^|[/.])t\.co\b/i,
  /goo\.gl/i,
  /is\.gd/i,
  /ow\.ly/i,
];
const URL_RE = /\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+/gi;

function normalizeSpace(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function mailSourceText({ profile, contact, campaign } = {}) {
  return [
    profile?.fullName,
    profile?.roleTitle,
    profile?.company,
    profile?.introText,
    profile?.postalAddress,
    profile?.optOutLine,
    contact?.name,
    contact?.company,
    contact?.email,
    campaign?.name,
  ]
    .filter((part) => part !== undefined && part !== null && String(part).trim() !== "")
    .map((part) => String(part))
    .join("\n");
}

function numbersIn(text) {
  const found = new Set();
  const re = /\d+(?:[.,]\d+)*/g;
  const value = String(text ?? "");
  let match;
  while ((match = re.exec(value)) !== null) {
    const clean = match[0].replace(/,/g, "");
    if (clean) found.add(clean);
  }
  return found;
}

// Key for copy-paste detection: body lowercased, without names and punctuation.
export function mailSimilarityKey({ body, contact } = {}) {
  let text = String(body ?? "").toLowerCase();
  const tokens = [firstNameOf(contact?.name), contact?.name, contact?.company]
    .map((value) => String(value ?? "").trim().toLowerCase())
    .filter((value) => value.length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const token of tokens) {
    text = text.split(token).join(" ");
  }
  text = text.replace(/[^a-z0-9]+/g, " ").trim();
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

export function runMailChecks({
  mail,
  profile,
  contact,
  campaign,
  existingKeys = [],
} = {}) {
  const issues = [];
  const add = (code, message) => issues.push({ code, message });

  const subject = String(mail?.subject ?? "").trim();
  const body = String(mail?.body ?? "").trim();
  if (!subject || !body) {
    add(CHECK_CODES.EMPTY, "Subject and body are required.");
    return { ok: false, issues };
  }

  const source = mailSourceText({ profile, contact, campaign });
  const sourceLower = source.toLowerCase();

  if (/[\r\n]/.test(subject) || body.includes("\r")) {
    add(CHECK_CODES.CRLF, "Subject and body must not contain broken line breaks.");
  }
  if (subject.length < MAIL_LIMITS.SUBJECT_MIN || subject.length > MAIL_LIMITS.SUBJECT_MAX) {
    add(CHECK_CODES.SUBJECT, `Subject must be ${MAIL_LIMITS.SUBJECT_MIN}-${MAIL_LIMITS.SUBJECT_MAX} characters.`);
  }
  if (body.length < MAIL_LIMITS.BODY_MIN || body.length > MAIL_LIMITS.BODY_MAX) {
    add(CHECK_CODES.LENGTH, `Body must be ${MAIL_LIMITS.BODY_MIN}-${MAIL_LIMITS.BODY_MAX} characters.`);
  }

  const combined = `${subject}\n${body}`;
  if (PLACEHOLDER_PATTERNS.some((re) => re.test(combined))) {
    add(CHECK_CODES.PLACEHOLDER, "Mail has an unfilled placeholder.");
  }

  const first = firstNameOf(contact?.name);
  if (first) {
    if (!body.toLowerCase().includes(first.toLowerCase())) {
      add(CHECK_CODES.GREETING, "Mail must use the contact first name.");
    }
  } else if (/\bHi\s*,/i.test(body)) {
    add(CHECK_CODES.GREETING, "Mail greets an empty name.");
  }

  const footerParts = [
    profile?.fullName,
    profile?.postalAddress,
    profile?.optOutLine || "Reply STOP to opt out.",
  ]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean);
  for (const part of footerParts) {
    if (!body.includes(part)) {
      add(CHECK_CODES.FOOTER, "Mail must include your name, postal address and opt-out line.");
      break;
    }
  }

  const sourceNumbers = numbersIn(source);
  for (const token of numbersIn(combined)) {
    if (!sourceNumbers.has(token)) {
      add(CHECK_CODES.NUMBER, "Mail has a number that is not in your profile or contact data.");
      break;
    }
  }

  BANNED_CLAIM_RE.lastIndex = 0;
  let banned;
  while ((banned = BANNED_CLAIM_RE.exec(combined)) !== null) {
    const claim = banned[0].toLowerCase();
    if (!sourceLower.includes(claim)) {
      add(CHECK_CODES.BANNED_CLAIM, "Mail has a claim about salary, visa or a guarantee.");
      break;
    }
  }

  const links = combined.match(URL_RE) ?? [];
  if (links.length > MAIL_LIMITS.MAX_LINKS) {
    add(CHECK_CODES.LINK, `Mail must have at most ${MAIL_LIMITS.MAX_LINKS} links.`);
  }
  if (links.some((link) => SHORTENER_PATTERNS.some((re) => re.test(link)))) {
    add(CHECK_CODES.LINK, "Mail must not use link shorteners.");
  }

  if (mail?.usedFacts !== undefined) {
    const facts = Array.isArray(mail.usedFacts) ? mail.usedFacts : null;
    const sourceNorm = normalizeSpace(source).toLowerCase();
    if (
      !facts ||
      facts.length > MAIL_LIMITS.MAX_USED_FACTS ||
      facts.some(
        (fact) =>
          typeof fact !== "string" ||
          fact.trim().length === 0 ||
          fact.length > MAIL_LIMITS.FACT_MAX ||
          !sourceNorm.includes(normalizeSpace(fact).toLowerCase()),
      )
    ) {
      add(CHECK_CODES.USED_FACTS, "Mail must list only facts from your profile or contact data.");
    }
  }

  const key = mailSimilarityKey({ body, contact });
  if (Array.isArray(existingKeys) && existingKeys.length > 0 && existingKeys.includes(key)) {
    add(CHECK_CODES.SIMILAR, "Mail is too close to another draft in this campaign.");
  }

  return { ok: issues.length === 0, issues };
}
