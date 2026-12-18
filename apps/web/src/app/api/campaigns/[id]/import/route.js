import { prisma } from "@coldfire/db";
import {
  ERROR_CODES,
  AppError,
  LIMITS,
  cleanImport,
  importSchema,
  ok,
  parseInput,
} from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMPORT_BODY_MAX_BYTES = 700 * 1024;
const BAD_ROWS_LIMIT = 500;

export const POST = route(
  async (request, { user, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const campaign = await prisma.campaign.findFirst({
      where: { id, userId: user.id },
      select: { id: true },
    });
    if (!campaign) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const body = await readJson(request, { maxBytes: IMPORT_BODY_MAX_BYTES });
    const { data, fields } = parseInput(importSchema, body);
    if (fields) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the form and try again.", { fields });
    }

    const [suppressions, existing, doNotContact] = await Promise.all([
      prisma.suppressionEntry.findMany({ where: { userId: user.id }, select: { email: true } }),
      prisma.contact.findMany({ where: { campaignId: campaign.id }, select: { email: true } }),
      prisma.doNotContact.findMany({ select: { email: true } }),
    ]);

    const result = cleanImport(data.text, {
      suppressed: [...suppressions, ...doNotContact],
      existing,
      maxRows: LIMITS.MAX_IMPORT_ROWS,
    });

    if (result.overLimit > 0) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        `Paste is over the limit. Max ${LIMITS.MAX_IMPORT_ROWS} rows per import. Split the list and import the rest in another batch.`,
      );
    }

    let inserted = 0;
    if (result.accepted.length > 0) {
      const created = await prisma.contact.createMany({
        data: result.accepted.map((row) => ({
          campaignId: campaign.id,
          email: row.email,
          name: row.name,
          company: row.company,
          status: "VALID",
        })),
        skipDuplicates: true,
      });
      inserted = created.count;
    }

    const contactsTotal = await prisma.contact.count({ where: { campaignId: campaign.id } });
    const badRows = result.removed.slice(0, BAD_ROWS_LIMIT).map((row) => ({
      line: row.line,
      reason: row.reason,
      email: row.email,
      raw: row.raw,
    }));

    await audit(user.id, "CAMPAIGN_IMPORT", {
      campaignId: campaign.id,
      total: result.total,
      accepted: inserted,
      removed: result.counts.removed,
      byReason: result.counts.byReason,
    });

    return ok({
      report: {
        total: result.total,
        accepted: inserted,
        removed: result.counts.removed,
        byReason: result.counts.byReason,
        badRows,
        badRowsTruncated: result.removed.length > BAD_ROWS_LIMIT,
        contactsTotal,
      },
    });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `import:user:${user.id}`, limit: 10, windowSeconds: 60 },
    ],
  },
);
