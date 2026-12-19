import { prisma } from "@coldfire/db";
import { ERROR_CODES, fail, ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { getClientIp, hashKey } from "@/lib/rate-limit";

export const GET = route(
  async () => {
    const startedAt = performance.now();
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      return fail(ERROR_CODES.SERVICE_UNAVAILABLE, "Database is not reachable.");
    }
    const dbMs = (performance.now() - startedAt).toFixed(1);
    return ok(
      { status: "ok", db: "up" },
      { headers: { "Server-Timing": `db;dur=${dbMs}` } },
    );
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
