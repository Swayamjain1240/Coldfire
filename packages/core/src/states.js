import { ROLES } from "./constants.js";

// Message state machine from the design.
// draft -> approved -> queued -> sending -> sent -> delivered -> opened -> replied
// side exits: stopped, bounced, failed

export const MESSAGE_STATES = Object.freeze({
  DRAFT: "DRAFT",
  NEEDS_REVIEW: "NEEDS_REVIEW",
  APPROVED: "APPROVED",
  QUEUED: "QUEUED",
  SENDING: "SENDING",
  SENT: "SENT",
  DELIVERED: "DELIVERED",
  OPENED: "OPENED",
  REPLIED: "REPLIED",
  STOPPED: "STOPPED",
  BOUNCED: "BOUNCED",
  FAILED: "FAILED",
});

const TRANSITIONS = Object.freeze({
  DRAFT: ["APPROVED", "NEEDS_REVIEW", "STOPPED"],
  NEEDS_REVIEW: ["APPROVED", "DRAFT", "STOPPED"],
  APPROVED: ["QUEUED", "DRAFT", "STOPPED"],
  QUEUED: ["SENDING", "APPROVED", "STOPPED", "FAILED"],
  SENDING: ["SENT", "FAILED", "BOUNCED", "STOPPED"],
  SENT: ["DELIVERED", "BOUNCED", "FAILED", "OPENED", "REPLIED"],
  DELIVERED: ["OPENED", "REPLIED", "BOUNCED", "STOPPED"],
  OPENED: ["REPLIED", "STOPPED"],
  REPLIED: [],
  STOPPED: [],
  BOUNCED: [],
  FAILED: ["APPROVED", "QUEUED"],
});

// Terminal states never send again.
const TERMINAL = new Set(["REPLIED", "STOPPED", "BOUNCED"]);

export function canTransition(from, to) {
  const allowed = TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

export function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid message transition: ${from} -> ${to}`);
  }
}

export function isTerminal(state) {
  return TERMINAL.has(state);
}

export function isRoleValid(role) {
  return Object.values(ROLES).includes(role);
}
