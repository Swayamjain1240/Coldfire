import { SESSION_COOKIE, ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { audit } from "@/lib/audit";
import {
  clearSessionCookie,
  destroySessionByToken,
  getSessionUserByToken,
} from "@/lib/session";

export const POST = route(
  async (request) => {
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    if (token) {
      const user = await getSessionUserByToken(token);
      await destroySessionByToken(token);
      if (user) await audit(user.id, "AUTH_SIGNOUT", {});
    }
    await clearSessionCookie();
    return ok({ signedOut: true });
  },
  { csrf: true },
);
