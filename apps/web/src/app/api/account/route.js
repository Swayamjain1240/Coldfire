import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  deleteAccountSchema,
  ok,
  parseInput,
} from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { deleteAccount } from "@/lib/account";
import { audit } from "@/lib/audit";
import { verifyPassword } from "@/lib/password";
import { clearSessionCookie } from "@/lib/session";
import { deleteUserResumes } from "@/lib/storage";

const WRONG_PASSWORD = "Password is incorrect.";

// Delete the signed-in account. Confirm step: body must have { confirm: "DELETE", password }.
// The service adds every user address to the global do-not-contact list, writes one
// ACCOUNT_DELETED audit row, deletes the user (cascades all data) and removes resumes.
export const DELETE = route(
  async (request, { user }) => {
    const body = await readJson(request);
    const { data, fields } = parseInput(deleteAccountSchema, body);
    if (fields) {
      await audit(user.id, "ACCOUNT_DELETE_REFUSED", { reason: "INVALID_CONFIRM" });
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "Type DELETE and enter your password to confirm.",
        { fields },
      );
    }

    const row = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, passwordHash: true },
    });
    if (!row) {
      throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Sign in to continue.");
    }

    const valid = await verifyPassword(row.passwordHash, data.password);
    if (!valid) {
      await audit(user.id, "ACCOUNT_DELETE_REFUSED", { reason: "BAD_PASSWORD" });
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, WRONG_PASSWORD, {
        fields: { password: WRONG_PASSWORD },
      });
    }

    const result = await deleteAccount({
      prisma,
      userId: row.id,
      userEmail: row.email,
      deleteResumes: deleteUserResumes,
    });

    await clearSessionCookie();
    return ok(result);
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `account-delete:user:${user.id}`, limit: 5, windowSeconds: 60 },
    ],
  },
);
