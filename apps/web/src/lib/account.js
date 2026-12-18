import { normalizeEmail } from "@coldfire/core";

// Account delete service. Collects every address tied to the user, adds them to
// the global do-not-contact list, writes one audit row, then deletes the user row.
// Foreign keys cascade all user data (profile, campaigns, contacts, messages, events,
// replies, suppressions, mailboxes, domain checks, sessions). Audit rows stay with
// userId set to null.

export async function collectUserAddresses({ prisma, userId, userEmail = null } = {}) {
  const [contacts, suppressions, replies] = await Promise.all([
    prisma.contact.findMany({
      where: { campaign: { userId } },
      select: { email: true },
    }),
    prisma.suppressionEntry.findMany({
      where: { userId },
      select: { email: true },
    }),
    prisma.reply.findMany({
      where: { userId },
      select: { fromEmail: true },
    }),
  ]);

  const seen = new Set();
  const add = (value) => {
    const email = normalizeEmail(value);
    if (email) seen.add(email);
  };
  for (const row of contacts) add(row.email);
  for (const row of suppressions) add(row.email);
  for (const row of replies) add(row.fromEmail);
  add(userEmail);
  return [...seen].sort();
}

export async function deleteAccount({ prisma, userId, userEmail = null, deleteResumes = null } = {}) {
  const counts = {
    campaigns: await prisma.campaign.count({ where: { userId } }),
    contacts: await prisma.contact.count({ where: { campaign: { userId } } }),
    messages: await prisma.message.count({ where: { userId } }),
    replies: await prisma.reply.count({ where: { userId } }),
    suppressions: await prisma.suppressionEntry.count({ where: { userId } }),
    domainChecks: await prisma.domainCheck.count({ where: { userId } }),
    mailboxes: await prisma.mailbox.count({ where: { userId } }),
  };

  const addresses = await collectUserAddresses({ prisma, userId, userEmail });

  const result = await prisma.$transaction(async (tx) => {
    let added = 0;
    if (addresses.length > 0) {
      const created = await tx.doNotContact.createMany({
        data: addresses.map((email) => ({ email, reason: "ACCOUNT_DELETED" })),
        skipDuplicates: true,
      });
      added = created.count;
    }

    // userId is null on purpose: the row must stay after the user row is gone.
    await tx.auditLog.create({
      data: {
        userId: null,
        action: "ACCOUNT_DELETED",
        meta: {
          deletedUserId: userId,
          addresses: addresses.length,
          doNotContactAdded: added,
          counts,
        },
      },
    });

    await tx.user.delete({ where: { id: userId } });
    return { doNotContactAdded: added };
  });

  if (typeof deleteResumes === "function") {
    await deleteResumes(userId).catch(() => {});
  }

  return {
    deleted: true,
    addresses: addresses.length,
    doNotContactAdded: result.doNotContactAdded,
    counts,
  };
}
