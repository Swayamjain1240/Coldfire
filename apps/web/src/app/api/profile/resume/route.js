import { prisma } from "@coldfire/db";
import { ERROR_CODES, AppError, LIMITS, ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { deleteResume, readResume, saveResume } from "@/lib/storage";

const MAX_UPLOAD_BYTES = LIMITS.RESUME_MAX_BYTES + 64 * 1024;

function safeFileName(name) {
  const base = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .split(/[\\/]/)
    .pop()
    .trim()
    .slice(0, 120);
  if (!base) return "resume.pdf";
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

export const GET = route(
  async (request, { user }) => {
    const profile = await prisma.senderProfile.findUnique({
      where: { userId: user.id },
      select: { resumeStorageKey: true, resumeFileName: true },
    });
    if (!profile?.resumeStorageKey) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "No resume uploaded.");
    }
    const bytes = await readResume(profile.resumeStorageKey);
    if (!bytes) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "No resume uploaded.");
    }
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeFileName(profile.resumeFileName)}"`,
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, no-store",
      },
    });
  },
  {
    auth: "required",
    rateLimits: (request, { user }) => [
      { key: `resume:get:user:${user.id}`, limit: 60, windowSeconds: 60 },
    ],
  },
);

export const POST = route(
  async (request, { user }) => {
    const declared = Number(request.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
      throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, "Resume must be 2 MB or less.");
    }

    const profile = await prisma.senderProfile.findUnique({
      where: { userId: user.id },
      select: { id: true, resumeStorageKey: true },
    });
    if (!profile) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Save your profile first, then upload the resume.", {
        fields: { resume: "Save your profile first." },
      });
    }

    let form;
    try {
      form = await request.formData();
    } catch {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Send the resume as form data.");
    }
    const file = form.get("resume");
    if (!file || typeof file === "string") {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Choose a PDF resume to upload.", {
        fields: { resume: "Choose a PDF resume." },
      });
    }
    if (file.size === 0) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "The file is empty.", {
        fields: { resume: "The file is empty." },
      });
    }
    if (file.size > LIMITS.RESUME_MAX_BYTES) {
      throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, "Resume must be 2 MB or less.");
    }
    if (file.type && file.type !== "application/pdf") {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Upload a PDF file.", {
        fields: { resume: "Upload a PDF file." },
      });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length < 8 || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "This file is not a PDF.", {
        fields: { resume: "This file is not a PDF." },
      });
    }

    const fileName = safeFileName(file.name);
    const key = await saveResume(user.id, bytes);
    await prisma.senderProfile.update({
      where: { userId: user.id },
      data: {
        resumeStorageKey: key,
        resumeFileName: fileName,
        resumeSizeBytes: bytes.length,
      },
    });
    if (profile.resumeStorageKey && profile.resumeStorageKey !== key) {
      await deleteResume(profile.resumeStorageKey);
    }

    await audit(user.id, "RESUME_UPLOADED", { sizeBytes: bytes.length });
    return ok({ resume: { fileName, sizeBytes: bytes.length } });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `resume:post:user:${user.id}`, limit: 20, windowSeconds: 3600 },
    ],
  },
);

export const DELETE = route(
  async (request, { user }) => {
    const profile = await prisma.senderProfile.findUnique({
      where: { userId: user.id },
      select: { resumeStorageKey: true },
    });
    if (profile?.resumeStorageKey) {
      await prisma.senderProfile.update({
        where: { userId: user.id },
        data: { resumeStorageKey: null, resumeFileName: null, resumeSizeBytes: null },
      });
      await deleteResume(profile.resumeStorageKey);
      await audit(user.id, "RESUME_REMOVED", {});
    }
    return ok({ resume: null });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `resume:del:user:${user.id}`, limit: 20, windowSeconds: 3600 },
    ],
  },
);
