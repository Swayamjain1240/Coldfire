import { prisma } from "@coldfire/db";
import { AppError, ERROR_CODES, mailSimilarityKey, ok } from "@coldfire/core";
import { route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { computeExistingKeys, verifyMessage } from "@/lib/review";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BATCH = 200;

// Phase 6: approve all drafts of one campaign that pass the mail checks.
// Drafts that fail the checks stay as they are and are counted as skipped.
export const POST = route(
  async (request, { user, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const campaign = await prisma.campaign.findFirst({
      where: { id, userId: user.id },
      select: { id: true, name: true },
    });
    if (!campaign) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const profile = await prisma.senderProfile.findUnique({
      where: { userId: user.id },
    });
    if (!profile) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Save your sender profile first.", {
        fields: { profile: "Save your sender profile first." },
      });
    }

    const drafts = await prisma.message.findMany({
      where: { campaignId: campaign.id, status: { in: ["DRAFT", "NEEDS_REVIEW"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: MAX_BATCH,
      select: {
        id: true,
        subject: true,
        body: true,
        contact: { select: { name: true, company: true } },
      },
    });

    // Keys of mail already approved or sent. Keys of the drafts below are added as
    // each draft passes, so two similar drafts are not both approved.
    const existingKeys = await computeExistingKeys({
      prisma,
      campaignId: campaign.id,
      excludeStatuses: ["DRAFT", "NEEDS_REVIEW"],
    });
    let approved = 0;
    let skipped = 0;

    for (const draft of drafts) {
      const verdict = verifyMessage({
        message: { ...draft, campaign: { name: campaign.name } },
        profile,
        existingKeys,
      });
      if (!verdict.ok) {
        skipped += 1;
        continue;
      }
      const updated = await prisma.message.updateMany({
        where: { id: draft.id, status: { in: ["DRAFT", "NEEDS_REVIEW"] } },
        data: { status: "APPROVED", lastError: null },
      });
      if (updated.count === 0) {
        skipped += 1;
        continue;
      }
      await prisma.event.create({
        data: { messageId: draft.id, type: "APPROVED", meta: { by: "approve_all" } },
      });
      existingKeys.push(mailSimilarityKey({ body: draft.body, contact: draft.contact }));
      approved += 1;
    }

    await audit(user.id, "CAMPAIGN_APPROVED", {
      campaignId: campaign.id,
      approved,
      skipped,
    });

    return ok({ approved, skipped });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `approve-all:user:${user.id}`, limit: 10, windowSeconds: 60 },
    ],
  },
);
