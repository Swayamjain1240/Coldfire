import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  created,
  parseInput,
  signupSchema,
} from "@coldfire/core";
import { route, readJson } from "@/lib/api";
import { audit, hashForLog } from "@/lib/audit";
import { hashPassword } from "@/lib/password";
import { getClientIp, hashKey } from "@/lib/rate-limit";
import { PUBLIC_USER_SELECT, createSession, setSessionCookie } from "@/lib/session";

export const POST = route(
  async (request) => {
    const body = await readJson(request);
    const { data, fields } = parseInput(signupSchema, body);
    if (!data) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the form and try again.", {
        fields,
      });
    }

    const existing = await prisma.user.findUnique({
      where: { email: data.email },
      select: { id: true },
    });
    if (existing) {
      throw new AppError(
        ERROR_CODES.CONFLICT,
        "An account with this email already exists. Sign in instead.",
        { fields: { email: "This email is already registered." } },
      );
    }

    const passwordHash = await hashPassword(data.password);

    let result;
    try {
      result = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { name: data.name, email: data.email, passwordHash },
          select: PUBLIC_USER_SELECT,
        });
        const session = await createSession(user.id, tx);
        return { user, session };
      });
    } catch (error) {
      if (error?.code === "P2002") {
        throw new AppError(ERROR_CODES.CONFLICT, "An account with this email already exists.");
      }
      throw error;
    }

    await setSessionCookie(result.session.token);
    await audit(result.user.id, "AUTH_SIGNUP", { ipHash: hashForLog(getClientIp(request)) });

    return created({ user: result.user });
  },
  {
    csrf: true,
    rateLimits: (request) => [
      {
        key: `signup:ip:${hashKey(getClientIp(request))}`,
        limit: 5,
        windowSeconds: 3600,
      },
    ],
  },
);
