import crypto from "node:crypto";
import { prisma } from "@coldfire/db";

// Short hash for logs: lets us correlate events without storing raw emails or IPs.
export function hashForLog(value) {
  return crypto.createHash("sha256").update(String(value ?? "")).digest("hex").slice(0, 16);
}

// Best-effort audit trail. Never log passwords or mail bodies.
export async function audit(userId, action, meta) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: userId ?? null,
        action,
        meta: meta ?? undefined,
      },
    });
  } catch {
    console.error("audit_write_failed", action);
  }
}
