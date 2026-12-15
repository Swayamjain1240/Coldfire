import { ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { getClientIp, hashKey } from "@/lib/rate-limit";

export const GET = route(
  async (request, { user }) => {
    return ok({ user });
  },
  {
    auth: "required",
    rateLimits: (request) => [
      {
        key: `me:ip:${hashKey(getClientIp(request))}`,
        limit: 120,
        windowSeconds: 60,
      },
    ],
  },
);
