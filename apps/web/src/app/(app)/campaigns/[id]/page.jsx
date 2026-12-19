import { notFound } from "next/navigation";
import { prisma } from "@coldfire/db";
import { effectiveDailyLimit, warmupDayNumber } from "@coldfire/core";
import CampaignWorkspace from "@/components/campaigns/CampaignWorkspace";
import { getEnv } from "@/lib/env";
import { requireUser } from "@/lib/session";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata = { title: "Campaign - Coldfire" };

export default async function CampaignPage({ params }) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID_RE.test(String(id ?? ""))) notFound();

  const row = await prisma.campaign.findFirst({
    where: { id, userId: user.id },
    select: {
      id: true,
      name: true,
      status: true,
      dailyLimit: true,
      gapMinSeconds: true,
      gapMaxSeconds: true,
      perDomainGapSeconds: true,
      warmup: true,
      warmupStartedAt: true,
      _count: { select: { contacts: true } },
    },
  });
  if (!row) notFound();

  const [draftRows, messages] = await Promise.all([
    prisma.message.findMany({
      where: {
        campaignId: row.id,
        status: { in: ["DRAFT", "NEEDS_REVIEW", "APPROVED"] },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 12,
      select: {
        id: true,
        status: true,
        subject: true,
        body: true,
        lastError: true,
        contact: { select: { email: true, name: true, company: true } },
      },
    }),
    prisma.message.findMany({
      where: { campaignId: row.id },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: {
        id: true,
        status: true,
        subject: true,
        lastError: true,
        contact: { select: { email: true } },
      },
    }),
  ]);
  const drafts = draftRows.map((draft) => ({
    id: draft.id,
    status: draft.status,
    subject: draft.subject,
    body: draft.body,
    lastError: draft.lastError,
    contactEmail: draft.contact.email,
    contactName: draft.contact.name,
    contactCompany: draft.contact.company,
  }));

  const warmupDay = row.warmup ? warmupDayNumber(row.warmupStartedAt) : null;
  const warmupCap = row.warmup ? effectiveDailyLimit(row, { warmupDay }) : null;
  const campaign = {
    id: row.id,
    name: row.name,
    status: row.status,
    dailyLimit: row.dailyLimit,
    gapMinSeconds: row.gapMinSeconds,
    gapMaxSeconds: row.gapMaxSeconds,
    perDomainGapSeconds: row.perDomainGapSeconds,
    warmup: row.warmup,
    warmupStarted: Boolean(row.warmupStartedAt),
    warmupDay,
    warmupCap,
    contactCount: row._count.contacts,
  };
  const recentMessages = messages.map((message) => ({
    id: message.id,
    status: message.status,
    subject: message.subject,
    lastError: message.lastError,
    contactEmail: message.contact.email,
  }));
  const { mailTestMode } = getEnv();

  return (
    <CampaignWorkspace
      campaign={campaign}
      recentMessages={recentMessages}
      drafts={drafts}
      testMode={mailTestMode}
    />
  );
}
