import { FOLLOWUP_DELAY_DAYS, REPLY_LABELS } from "./constants.js";
import { firstNameOf } from "./templates.js";
import { normalizeEmail } from "./validators.js";

// Pure reply rules. No DB, no network, no AI call.
// - Detect auto-replies (do not stop follow-ups).
// - Detect opt-out words.
// - Put a reply into one of five labels.
// - Build one short follow-up mail.

export { REPLY_LABELS };
export const REPLY_LABEL_LIST = Object.freeze(Object.values(REPLY_LABELS));

export const REPLY_TEXT_MAX = 4000;

const AUTO_REPLY_PATTERNS = [
  /\bautomatic\s+(reply|response)\b/i,
  /\bauto[ -]?reply\b/i,
  /\bautoreply\b/i,
  /\bout of (the )?office\b/i,
  /\bout-of-office\b/i,
  /\bOOO\b/,
  /\bon (vacation|annual leave|leave)\b/i,
  /\bwill be (away|out of (the )?office)\b/i,
  /\blimited access to (email|e-mail)\b/i,
  /\breturn(ing)? to the office\b/i,
  /\bautomated (message|response)\b/i,
  /\bdo not reply to this (email|message)\b/i,
];

const OPT_OUT_PATTERNS = [
  /\bstop\b/i,
  /\bunsubscribe\b/i,
  /\bremove me\b/i,
  /\bremove my (email|address)\b/i,
  /\bdo not contact\b/i,
  /\bdon'?t contact\b/i,
  /\btake me off\b/i,
  /\bopt[ -]?out\b/i,
  /\bno more (emails|messages|mail)\b/i,
  /\bstop (emailing|contacting|sending)\b/i,
];

const NO_PATTERNS = [
  /\bnot interested\b/i,
  /\bnot a (good )?fit\b/i,
  /\bnot suitable\b/i,
  /\bno,?\s+thank(s| you)\b/i,
  /\bnot moving forward\b/i,
  /\bwon'?t be moving forward\b/i,
  /\bposition (is |has been )?filled\b/i,
  /\balready filled\b/i,
  /\bno (current )?openings?\b/i,
  /\bnot hiring\b/i,
  /\bregret to inform\b/i,
  /\bunsuccessful\b/i,
  /\bcannot offer\b/i,
  /\bwe (must )?pass\b/i,
  /\bdecline\b/i,
  /\breject(ed|ion)?\b/i,
];

const NOT_NOW_PATTERNS = [
  /\bnot (right )?now\b/i,
  /\bnot at this time\b/i,
  /\bnot (right )?now,? but\b/i,
  /\bmaybe later\b/i,
  /\blater\b/i,
  /\bnext (quarter|month|year|season)\b/i,
  /\bin (a )?few (months|weeks)\b/i,
  /\bkeep (my|your) (resume|cv|details)\b/i,
  /\bkeep you in mind\b/i,
  /\bfuture (openings|opportunities|roles)\b/i,
  /\breach out (again )?(later|in the future)\b/i,
  /\bcircle back\b/i,
];

const INTERESTED_PATTERNS = [
  /\binterested\b/i,
  /\bwould like to (chat|talk|discuss|learn more|connect|know more)\b/i,
  /\bhappy to (chat|talk|connect)\b/i,
  /\bglad to (chat|talk|connect)\b/i,
  /\blet'?s (talk|chat|connect|schedule|set up)\b/i,
  /\bschedule a (call|meeting|chat)\b/i,
  /\bavailable for a (call|chat)\b/i,
  /\bshort call\b/i,
  /\btell me more\b/i,
  /\bshare more\b/i,
  /\bplease send\b/i,
  /\bsounds good\b/i,
  /\binterview\b/i,
  /\bdiscuss (this|the role|the role further|the opportunity)\b/i,
  /\bwould love to\b/i,
];

function testAny(patterns, text) {
  return patterns.some((re) => re.test(text));
}

function headerValue(headers, name) {
  if (!headers) return "";
  const wanted = String(name).toLowerCase();
  if (typeof headers.get === "function") {
    return String(headers.get(name) ?? headers.get(wanted) ?? "");
  }
  if (Array.isArray(headers)) {
    const hit = headers.find((item) => String(item?.key ?? item?.name ?? "").toLowerCase() === wanted);
    return String(hit?.value ?? "");
  }
  if (typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === wanted) {
        return Array.isArray(value) ? value.join(" ") : String(value ?? "");
      }
    }
  }
  return "";
}

export function detectAutoReply({ subject = "", text = "", headers = null } = {}) {
  const autoSubmitted = headerValue(headers, "auto-submitted").toLowerCase();
  if (autoSubmitted && autoSubmitted.includes("auto-replied")) return true;
  const autoReply = headerValue(headers, "x-autoreply").toLowerCase();
  if (["yes", "true", "1"].includes(autoReply.trim())) return true;
  const precedence = headerValue(headers, "precedence").toLowerCase();
  if (precedence.includes("auto_reply")) return true;
  const body = `${String(subject ?? "")}\n${String(text ?? "")}`;
  return testAny(AUTO_REPLY_PATTERNS, body);
}

export function detectOptOut(text = "") {
  return testAny(OPT_OUT_PATTERNS, String(text ?? ""));
}

// Order matters: auto reply, hard no, not now, interested, unclear.
export function classifyReply({ subject = "", text = "", headers = null } = {}) {
  if (detectAutoReply({ subject, text, headers })) return REPLY_LABELS.AUTO_REPLY;
  const body = `${String(subject ?? "")}\n${String(text ?? "")}`;
  if (testAny(NO_PATTERNS, body)) return REPLY_LABELS.NO;
  if (testAny(NOT_NOW_PATTERNS, body)) return REPLY_LABELS.NOT_NOW;
  if (testAny(INTERESTED_PATTERNS, body)) return REPLY_LABELS.INTERESTED;
  return REPLY_LABELS.UNCLEAR;
}

export function followUpDelayMs() {
  return FOLLOWUP_DELAY_DAYS * 24 * 60 * 60 * 1000;
}

export function followUpIdempotencyKey(campaignId, contactId) {
  return `followup:${campaignId}:${contactId}`;
}

export function followUpSubject(originalSubject) {
  const base = String(originalSubject ?? "")
    .replace(/^(re|fwd|fw)\s*:\s*/i, "")
    .replace(/[\r\n]+/g, " ")
    .trim();
  const subject = base ? `Following up: ${base}` : "Following up on my note";
  return subject.slice(0, 120);
}

export function buildFollowUpMail({ profile, contact, originalSubject = "" } = {}) {
  const first = firstNameOf(contact?.name) || "there";
  const company = String(contact?.company ?? "").trim();
  const line = company
    ? `I wanted to follow up on my note about the opportunity at ${company}. If you have a moment, I would be glad to share more about my work.`
    : "I wanted to follow up on my note. If you have a moment, I would be glad to share more about my work.";
  const lines = [
    `Hi ${first},`,
    "",
    line,
    "",
    String(profile?.fullName ?? "").trim(),
    String(profile?.postalAddress ?? "").trim(),
    String(profile?.optOutLine ?? "Reply STOP to opt out.").trim(),
  ];
  return {
    subject: followUpSubject(originalSubject),
    text: lines.join("\n"),
  };
}

// Pure check before a delayed follow-up job creates a second mail.
export function canSendFollowUp({ message, suppressed = false, campaignStatus = "" } = {}) {
  if (!message) return { eligible: false, reason: "MESSAGE_NOT_FOUND" };
  if (message.isFollowUp) return { eligible: false, reason: "MAX_TWO_MAILS" };
  if (message.followUpDisabled) return { eligible: false, reason: "FOLLOWUP_DISABLED" };
  if (message.repliedAt) return { eligible: false, reason: "REPLIED" };
  if (message.followUpSentAt) return { eligible: false, reason: "ALREADY_SENT" };
  if (!["SENT", "DELIVERED", "OPENED"].includes(message.status)) {
    return { eligible: false, reason: `STATUS_${message.status}` };
  }
  if (["PAUSED", "STOPPED"].includes(campaignStatus)) {
    return { eligible: false, reason: `CAMPAIGN_${campaignStatus}` };
  }
  if (suppressed) return { eligible: false, reason: "SUPPRESSED" };
  return { eligible: true, reason: "OK" };
}

export function replyFromAddress(from) {
  const raw = String(from ?? "").trim();
  const angle = raw.match(/<([^>]+)>/);
  const address = angle ? angle[1] : raw;
  return normalizeEmail(address.replace(/^mailto:/i, ""));
}
