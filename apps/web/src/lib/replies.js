// Shared reply label and follow-up actions for the web API routes.
// No mail body in logs or audit rows.

export async function cancelPendingFollowUps({ prisma, userId, contactId, replyId = null, reason = "REPLIED" } = {}) {
  const pending = await prisma.message.findMany({
    where: {
      userId,
      contactId,
      isFollowUp: true,
      status: { in: ["QUEUED", "APPROVED"] },
    },
    select: { id: true },
  });
  if (pending.length === 0) return [];
  const ids = pending.map((row) => row.id);
  await prisma.message.updateMany({
    where: { id: { in: ids }, status: { in: ["QUEUED", "APPROVED"] } },
    data: { status: "STOPPED", lastError: "Follow-up cancelled." },
  });
  for (const id of ids) {
    await prisma.event.create({
      data: {
        messageId: id,
        type: "STOPPED",
        meta: { reason, ...(replyId ? { replyId } : {}) },
      },
    });
  }
  return ids;
}

export async function stopOtherPendingMail({ prisma, userId, email, excludeMessageId = null, reason = "SUPPRESSED" } = {}) {
  const contacts = await prisma.contact.findMany({
    where: { email, campaign: { userId } },
    select: { id: true },
  });
  if (contacts.length === 0) return [];
  const pending = await prisma.message.findMany({
    where: {
      userId,
      contactId: { in: contacts.map((c) => c.id) },
      status: { in: ["APPROVED", "QUEUED"] },
      ...(excludeMessageId ? { id: { not: excludeMessageId } } : {}),
    },
    select: { id: true },
  });
  if (pending.length === 0) return [];
  const ids = pending.map((row) => row.id);
  await prisma.message.updateMany({
    where: { id: { in: ids }, status: { in: ["APPROVED", "QUEUED"] } },
    data: { status: "STOPPED", lastError: "Suppressed after reply." },
  });
  for (const id of ids) {
    await prisma.event.create({
      data: { messageId: id, type: "STOPPED", meta: { reason } },
    });
  }
  return ids;
}

// Apply a label chosen by the user. A human label marks the mail REPLIED and cancels
// pending follow-ups. NO or an opt-out reply adds a suppression entry for the address.
export async function applyReplyLabel({ prisma, reply, label } = {}) {
  const message = reply.message;
  const isAuto = label === "AUTO_REPLY";
  const stamp = reply.receivedAt ?? new Date();

  await prisma.reply.update({
    where: { id: reply.id },
    data: { label },
  });

  const messageData = { replyLabel: label, replyAt: message.replyAt ?? stamp };
  if (!isAuto) {
    messageData.status = "REPLIED";
    messageData.repliedAt = message.repliedAt ?? stamp;
  }
  await prisma.message.update({ where: { id: message.id }, data: messageData });
  await prisma.event.create({
    data: {
      messageId: message.id,
      type: "REPLY_LABELED",
      meta: { label, by: "user", replyId: reply.id },
    },
  });

  let cancelled = 0;
  if (!isAuto) {
    const ids = await cancelPendingFollowUps({
      prisma,
      userId: reply.userId,
      contactId: message.contactId,
      replyId: reply.id,
      reason: "REPLY_LABELED",
    });
    cancelled = ids.length;
    if (cancelled > 0) {
      await prisma.event.create({
        data: {
          messageId: message.id,
          type: "FOLLOWUP_CANCELLED",
          meta: { reason: "REPLY_LABELED", replyId: reply.id, cancelled },
        },
      });
    }
  }

  let suppressed = false;
  let suppressionReason = null;
  if (label === "NO" || reply.isOptOut) {
    suppressionReason = reply.isOptOut ? "UNSUBSCRIBED" : "MANUAL";
    await prisma.suppressionEntry.upsert({
      where: { userId_email: { userId: reply.userId, email: reply.fromEmail } },
      update: {},
      create: { userId: reply.userId, email: reply.fromEmail, reason: suppressionReason },
    });
    await stopOtherPendingMail({
      prisma,
      userId: reply.userId,
      email: reply.fromEmail,
      excludeMessageId: message.id,
    });
    suppressed = true;
  }

  return { cancelled, suppressed, suppressionReason };
}
