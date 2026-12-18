import { prisma } from "@coldfire/db";
import { ERROR_CODES, AppError, effectiveDailyLimit, ok, warmupDayNumber } from "@coldfire/core";
import { route } from "@/lib/api";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GET = route(
  async (request, { user, params }) => {
    const { id } = await params;
    // A bad id and someone else's id look the same: not found.
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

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
        pausedReason: true,
        createdAt: true,
        _count: { select: { contacts: true } },
      },
    });
    if (!row) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const warmupDay = row.warmup ? warmupDayNumber(row.warmupStartedAt) : null;
    const warmupCap = row.warmup ? effectiveDailyLimit(row, { warmupDay }) : null;

    return ok({
      campaign: {
        id: row.id,
        name: row.name,
        status: row.status,
        dailyLimit: row.dailyLimit,
        gapMinSeconds: row.gapMinSeconds,
        gapMaxSeconds: row.gapMaxSeconds,
        perDomainGapSeconds: row.perDomainGapSeconds,
        warmup: row.warmup,
        warmupStartedAt: row.warmupStartedAt,
        warmupDay,
        warmupCap,
        pausedReason: row.pausedReason,
        createdAt: row.createdAt,
        contactCount: row._count.contacts,
      },
    });
  },
  { auth: "required" },
);
