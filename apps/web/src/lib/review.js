import { mailSimilarityKey, runMailChecks } from "@coldfire/core";

// Review helpers: similarity keys for the campaign and final checks before approve.

export const REVIEWED_STATUSES = [
  "APPROVED",
  "QUEUED",
  "SENDING",
  "SENT",
  "DELIVERED",
  "OPENED",
  "REPLIED",
  "BOUNCED",
];

export async function computeExistingKeys({ prisma, campaignId, excludeMessageId = null } = {}) {
  const rows = await prisma.message.findMany({
    where: {
      campaignId,
      status: { in: REVIEWED_STATUSES },
      body: { not: "" },
      ...(excludeMessageId ? { id: { not: excludeMessageId } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { body: true, contact: { select: { name: true, company: true } } },
  });
  return rows.map((row) => mailSimilarityKey({ body: row.body, contact: row.contact }));
}

export function verifyMessage({ message, profile, existingKeys = [] }) {
  return runMailChecks({
    mail: { subject: message.subject, body: message.body },
    profile,
    contact: message.contact,
    campaign: { name: message.campaign?.name ?? "" },
    existingKeys,
  });
}

export function issuesToFields(issues = []) {
  const fields = {};
  for (const issue of issues) {
    if (!fields[issue.code]) fields[issue.code] = issue.message;
  }
  return fields;
}
