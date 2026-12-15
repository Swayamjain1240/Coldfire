import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  SESSION_COOKIE,
  ok,
  parseInput,
  signinSchema,
} from "@coldfire/core";
import { route, readJson } from "@/lib/api";
import { audit, hashForLog } from "@/lib/audit";
import { getDummyHash, verifyPassword } from "@/lib/password";
import {
  getClientIp,
  hashKey,
  rateLimit,
  rateLimitHeaders,
} from "@/lib/rate-limit";
import { destroySessionByToken, createSession, setSessionCookie } from "@/lib/session";

export const POST = route(
  async (request) => {
    const body = await readJson(request);
    const { data, fields } = parseInput(signinSchema, body);
    if (!data) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the form and try again.", {
        fields,
      });
    }

    // Extra limit per email, on top of the IP limit. Stops guessing one account.
    const emailLimit = await rateLimit({
      key: `signin:email:${hashKey(data.email)}`,
      limit: 5,
      windowSeconds: 900,
    });
    if (!emailLimit.allowed) {
      throw new AppError(
        ERROR_CODES.RATE_LIMITED,
        "Too many sign in attempts. Wait a moment and try again.",
        { headers: rateLimitHeaders(emailLimit) },
      );
    }

    const user = await prisma.user.findUnique({ where: { email: data.email } });

    let valid = false;
    if (user) {
      valid = await verifyPassword(user.passwordHash, data.password);
    } else {
      // Same timing as a real check, so attackers cannot probe which emails exist.
      await verifyPassword(await getDummyHash(), data.password);
    }

    if (!user || !valid) {
      await audit(null, "AUTH_SIGNIN_FAIL", {
        emailHash: hashForLog(data.email),
        ipHash: hashForLog(getClientIp(request)),
      });
      throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Email or password is incorrect.");
    }

    // Drop the old session on this browser and any expired sessions, then rotate.
    const oldToken = request.cookies.get(SESSION_COOKIE)?.value;
    if (oldToken) await destroySessionByToken(oldToken);

    const session = await prisma.$transaction(async (tx) => {
      await tx.session.deleteMany({
        where: { userId: user.id, expiresAt: { lte: new Date() } },
      });
      return createSession(user.id, tx);
    });

    await setSessionCookie(session.token);
    await audit(user.id, "AUTH_SIGNIN_OK", { ipHash: hashForLog(getClientIp(request)) });

    return ok({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  },
  {
    csrf: true,
    rateLimits: (request) => [
      {
        key: `signin:ip:${hashKey(getClientIp(request))}`,
        limit: 10,
        windowSeconds: 900,
      },
    ],
  },
);
