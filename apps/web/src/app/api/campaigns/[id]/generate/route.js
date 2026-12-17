import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  generateSchema,
  ok,
  parseInput,
} from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { enqueueGenerateJobs } from "@/lib/queue";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Phase 6: queue AI draft jobs for the next valid contacts with no message.
// The worker writes each mail, runs the checks and saves a DRAFT or NEEDS_REVIEW row.
// The web app never calls the AI provider.
export const POST = route(
  async (request, { user, env, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const body = await readJson(request);
    const { data, fields } = parseInput(generateSchema, body);
    if (fields) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the request and try again.", { fields });
    }

    const campaign = await prisma.campaign.findFirst({
      where: { id, userId: user.id },
      select: { id: true, status: true },
    });
    if (!campaign) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }
    if (["PAUSED", "STOPPED"].includes(campaign.status)) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        `This campaign is ${campaign.status.toLowerCase()}. Start a new campaign to write drafts.`,
      );
    }

    const profile = await prisma.senderProfile.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!profile) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Save your sender profile first.", {
        fields: { profile: "Save your sender profile first." },
      });
    }

    const where = {
      campaignId: campaign.id,
      status: "VALID",
      messages: { none: {} },
    };
    const [total, contacts] = await Promise.all([
      prisma.contact.count({ where }),
      prisma.contact.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: data.limit,
        select: { id: true },
      }),
    ]);
    if (contacts.length === 0) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "No contacts left to write drafts for. Import more contacts or create a new campaign.",
      );
    }

    try {
      await enqueueGenerateJobs(
        env.redisUrl,
        contacts.map((contact) => ({ campaignId: campaign.id, contactId: contact.id })),
      );
    } catch {
      throw new AppError(
        ERROR_CODES.SERVICE_UNAVAILABLE,
        "Queue is not available. Check Redis and try again.",
      );
    }

    await audit(user.id, "CAMPAIGN_GENERATE_QUEUED", {
      campaignId: campaign.id,
      count: contacts.length,
    });

    return ok({
      queued: contacts.length,
      remaining: Math.max(0, total - contacts.length),
    });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `generate:user:${user.id}`, limit: 10, windowSeconds: 60 },
    ],
  },
);
