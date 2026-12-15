import { prisma } from "@coldfire/db";
import CampaignList from "@/components/campaigns/CampaignList";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Campaigns - Coldfire" };

export default async function CampaignsPage() {
  const user = await requireUser();
  const rows = await prisma.campaign.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 7,
    select: {
      id: true,
      name: true,
      status: true,
      dailyLimit: true,
      warmup: true,
      createdAt: true,
      _count: { select: { contacts: true } },
    },
  });

  const hasMore = rows.length > 6;
  const items = (hasMore ? rows.slice(0, 6) : rows).map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    dailyLimit: row.dailyLimit,
    warmup: row.warmup,
    createdAt: row.createdAt.toISOString(),
    contactCount: row._count.contacts,
  }));
  const initialNextCursor = hasMore ? items[items.length - 1].id : null;

  return <CampaignList initialItems={items} initialNextCursor={initialNextCursor} />;
}
