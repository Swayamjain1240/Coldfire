import { prisma } from "@coldfire/db";
import RepliesView from "@/components/replies/RepliesView";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Replies - Coldfire" };

// Phase 7: replies, labels and follow-ups for the signed-in user.
export default async function RepliesPage() {
  const user = await requireUser();

  const [replyRows, pendingRows, sentRows] = await Promise.all([
    prisma.reply.findMany({
      where: { userId: user.id },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      take: 30,
      select: {
        id: true,
        label: true,
        fromEmail: true,
        subject: true,
        text: true,
        isOptOut: true,
        receivedAt: true,
        messageId: true,
        message: {
          select: {
            status: true,
            followUpDueAt: true,
            followUpSentAt: true,
            followUpDisabled: true,
            contact: { select: { name: true } },
            campaign: { select: { id: true, name: true } },
          },
        },
      },
    }),
    prisma.message.findMany({
      where: {
        userId: user.id,
        isFollowUp: false,
        followUpDisabled: false,
        repliedAt: null,
        followUpSentAt: null,
        followUpDueAt: { not: null },
        status: { in: ["SENT", "DELIVERED", "OPENED"] },
      },
      orderBy: [{ followUpDueAt: "asc" }],
      take: 20,
      select: {
        id: true,
        subject: true,
        status: true,
        followUpDueAt: true,
        contact: { select: { name: true, email: true } },
        campaign: { select: { id: true, name: true } },
      },
    }),
    prisma.message.findMany({
      where: { userId: user.id, isFollowUp: true },
      orderBy: [{ createdAt: "desc" }],
      take: 20,
      select: {
        id: true,
        subject: true,
        status: true,
        createdAt: true,
        sentAt: true,
        contact: { select: { name: true, email: true } },
        campaign: { select: { id: true, name: true } },
      },
    }),
  ]);

  const replies = replyRows.map((row) => ({
    id: row.id,
    label: row.label,
    fromEmail: row.fromEmail,
    subject: row.subject,
    text: row.text,
    isOptOut: row.isOptOut,
    receivedAt: row.receivedAt.toISOString(),
    messageId: row.messageId,
    messageStatus: row.message.status,
    contactName: row.message.contact?.name ?? null,
    campaignName: row.message.campaign?.name ?? null,
    followUpDueAt: row.message.followUpDueAt?.toISOString() ?? null,
    followUpSentAt: row.message.followUpSentAt?.toISOString() ?? null,
    followUpDisabled: row.message.followUpDisabled,
  }));

  const pendingFollowUps = pendingRows.map((row) => ({
    id: row.id,
    subject: row.subject,
    status: row.status,
    followUpDueAt: row.followUpDueAt?.toISOString() ?? null,
    contactName: row.contact?.name ?? null,
    contactEmail: row.contact?.email ?? null,
    campaignName: row.campaign?.name ?? null,
  }));

  const sentFollowUps = sentRows.map((row) => ({
    id: row.id,
    subject: row.subject,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
    contactName: row.contact?.name ?? null,
    contactEmail: row.contact?.email ?? null,
    campaignName: row.campaign?.name ?? null,
  }));

  return (
    <RepliesView
      replies={replies}
      pendingFollowUps={pendingFollowUps}
      sentFollowUps={sentFollowUps}
    />
  );
}
