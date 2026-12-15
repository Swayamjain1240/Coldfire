import { notFound } from "next/navigation";
import { prisma } from "@coldfire/db";
import CampaignWorkspace from "@/components/campaigns/CampaignWorkspace";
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
      _count: { select: { contacts: true } },
    },
  });
  if (!row) notFound();

  const campaign = {
    id: row.id,
    name: row.name,
    status: row.status,
    dailyLimit: row.dailyLimit,
    gapMinSeconds: row.gapMinSeconds,
    gapMaxSeconds: row.gapMaxSeconds,
    perDomainGapSeconds: row.perDomainGapSeconds,
    warmup: row.warmup,
    contactCount: row._count.contacts,
  };

  return <CampaignWorkspace campaign={campaign} />;
}
