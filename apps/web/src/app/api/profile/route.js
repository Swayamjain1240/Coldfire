import { prisma } from "@coldfire/db";
import { ERROR_CODES, AppError, ok, parseInput, profileSchema } from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { getClientIp, hashKey } from "@/lib/rate-limit";

// Never return the storage key to the client.
const PROFILE_SELECT = Object.freeze({
  fullName: true,
  roleTitle: true,
  company: true,
  introText: true,
  postalAddress: true,
  optOutLine: true,
  resumeFileName: true,
  resumeSizeBytes: true,
  updatedAt: true,
});

function publicProfile(row) {
  if (!row) return null;
  return {
    fullName: row.fullName,
    roleTitle: row.roleTitle ?? "",
    company: row.company ?? "",
    introText: row.introText,
    postalAddress: row.postalAddress,
    optOutLine: row.optOutLine,
    resume: row.resumeFileName
      ? { fileName: row.resumeFileName, sizeBytes: row.resumeSizeBytes ?? 0 }
      : null,
    updatedAt: row.updatedAt,
  };
}

export const GET = route(
  async (request, { user }) => {
    const row = await prisma.senderProfile.findUnique({
      where: { userId: user.id },
      select: PROFILE_SELECT,
    });
    return ok({ profile: publicProfile(row) });
  },
  {
    auth: "required",
    rateLimits: (request) => [
      { key: `profile:get:ip:${hashKey(getClientIp(request))}`, limit: 120, windowSeconds: 60 },
    ],
  },
);

export const PUT = route(
  async (request, { user }) => {
    const body = await readJson(request);
    const { data, fields } = parseInput(profileSchema, body);
    if (fields) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the form and try again.", { fields });
    }

    const values = {
      fullName: data.fullName,
      roleTitle: data.roleTitle || null,
      company: data.company || null,
      introText: data.introText,
      postalAddress: data.postalAddress,
      optOutLine: data.optOutLine || "Reply STOP to opt out.",
    };

    const row = await prisma.senderProfile.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...values },
      update: values,
      select: PROFILE_SELECT,
    });

    await audit(user.id, "PROFILE_SAVED", {});
    return ok({ profile: publicProfile(row) });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `profile:put:user:${user.id}`, limit: 60, windowSeconds: 60 },
    ],
  },
);
