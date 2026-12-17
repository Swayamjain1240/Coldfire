import { mailSimilarityKey, runMailChecks } from "@coldfire/core";

// Review helpers: similarity keys for the campaign and final checks before approve.
// Keys cover every message with a body in the campaign (drafts too), so two
// near-identical drafts can never both be approved.

export async function computeExistingKeys({
  prisma,
  campaignId,
  excludeMessageId = null,
  excludeStatuses = null,
} = {}) {
  const rows = await prisma.message.findMany({
    where: {
      campaignId,
      ...(excludeMessageId ? { id: { not: excludeMessageId } } : {}),
      ...(excludeStatuses ? { status: { notIn: excludeStatuses } } : {}),
      body: { not: "" },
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
