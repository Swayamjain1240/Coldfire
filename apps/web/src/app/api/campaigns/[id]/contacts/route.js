import { prisma } from "@coldfire/db";
import { ERROR_CODES, AppError, ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { parseListParams } from "@/lib/list-params";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GET = route(
  async (request, { user, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const { limit, cursor } = parseListParams(request);
    // Run the owner check and the page query together. The page is dropped if the owner check fails.
    const [campaign, rows] = await Promise.all([
      prisma.campaign.findFirst({
        where: { id, userId: user.id },
        select: { id: true },
      }),
      prisma.contact.findMany({
        where: { campaignId: id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: limit + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true, email: true, name: true, company: true, status: true, createdAt: true },
      }),
    ]);
    if (!campaign) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? page[page.length - 1].id : null;

    return ok({ items: page, nextCursor });
  },
  { auth: "required" },
);
