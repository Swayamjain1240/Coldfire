// Simple plain-text template for Phase 4 test mail.
// Phase 6 replaces this with the AI personal writer.

export function firstNameOf(name) {
  const value = String(name ?? "").trim();
  if (!value) return "";
  return value.split(/\s+/)[0].slice(0, 40);
}

export function buildTestMail({ profile, contact }) {
  const first = firstNameOf(contact?.name) || "there";
  const lines = [
    `Hi ${first},`,
    "",
    String(profile?.introText ?? "").trim(),
    "",
    String(profile?.fullName ?? "").trim(),
    String(profile?.postalAddress ?? "").trim(),
    String(profile?.optOutLine ?? "Reply STOP to opt out.").trim(),
  ];
  return {
    subject: "Quick intro",
    text: lines.join("\n"),
  };
}
