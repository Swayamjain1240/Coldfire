import { prisma } from "@coldfire/db";
import { ERROR_CODES, AppError, campaignSchema, created, ok, parseInput } from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { parseListParams } from "@/lib/list-params";
import { getClientIp, hashKey } from "@/lib/rate-limit";

function publicCampaign(row) {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    dailyLimit: row.dailyLimit,
    gapMinSeconds: row.gapMinSeconds,
    gapMaxSeconds: row.gapMaxSeconds,
    perDomainGapSeconds: row.perDomainGapSeconds,
    warmup: row.warmup,
    createdAt: row.createdAt,
  };
}

export const GET = route(
  async (request, { user }) => {
    const { limit, cursor } = parseListParams(request);

    const rows = await prisma.campaign.findMany({
      where: { userId: user.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true,
        name: true,
        status: true,
        dailyLimit: true,
        gapMinSeconds: true,
        gapMaxSeconds: true,
        perDomainGapSeconds: true,
        warmup: true,
        createdAt: true,
        _count: { select: { contacts: true } },
      },
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? page[page.length - 1].id : null;

    return ok({
      items: page.map((row) => ({
        ...publicCampaign(row),
        contactCount: row._count.contacts,
      })),
      nextCursor,
    });
  },
  {
    auth: "required",
    rateLimits: (request) => [
      { key: `campaigns:get:ip:${hashKey(getClientIp(request))}`, limit: 120, windowSeconds: 60 },
    ],
  },
);

export const POST = route(
  async (request, { user }) => {
    const body = await readJson(request);
    const { data, fields } = parseInput(campaignSchema, body);
    if (fields) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the form and try again.", { fields });
    }

    const row = await prisma.campaign.create({
      data: {
        userId: user.id,
        name: data.name,
        dailyLimit: data.dailyLimit,
        gapMinSeconds: data.gapMinSeconds,
        gapMaxSeconds: data.gapMaxSeconds,
        perDomainGapSeconds: data.perDomainGapSeconds,
        warmup: data.warmup,
      },
      select: {
        id: true,
        name: true,
        status: true,
        dailyLimit: true,
        gapMinSeconds: true,
        gapMaxSeconds: true,
        perDomainGapSeconds: true,
        warmup: true,
        createdAt: true,
      },
    });

    await audit(user.id, "CAMPAIGN_CREATED", { campaignId: row.id });
    return created({ campaign: publicCampaign(row) });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `campaigns:post:user:${user.id}`, limit: 30, windowSeconds: 60 },
    ],
  },
);
