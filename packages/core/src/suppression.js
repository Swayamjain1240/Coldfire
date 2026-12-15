import { normalizeEmail } from "./validators.js";

// Build a lowercase email set from strings or { email } rows.
export function toEmailSet(list) {
  const set = new Set();
  for (const item of list ?? []) {
    const email = normalizeEmail(typeof item === "string" ? item : item?.email);
    if (email) set.add(email);
  }
  return set;
}

export function isSuppressed(email, set) {
  return set.has(normalizeEmail(email));
}
