import { prisma } from "@coldfire/db";
import { ERROR_CODES, fail, ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { getClientIp, hashKey } from "@/lib/rate-limit";

export const GET = route(
  async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      return fail(ERROR_CODES.SERVICE_UNAVAILABLE, "Database is not reachable.");
    }
    return ok({ status: "ok", db: "up" });
  },
  {
    rateLimits: (request) => [
      {
        key: `health:ip:${hashKey(getClientIp(request))}`,
        limit: 120,
        windowSeconds: 60,
      },
    ],
  },
);
