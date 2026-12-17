import { prisma } from "@coldfire/db";
import {
  ERROR_CODES,
  AppError,
  buildTestMail,
  ok,
  parseInput,
  testSendSchema,
} from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { enqueueSendJobs } from "@/lib/queue";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Phase 4: queue a small test send for the first contacts without a message.
// Test mode only: the worker rewrites every recipient to TEST_INBOX.
export const POST = route(
  async (request, { user, env, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    if (!env.mailTestMode) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "Test sending needs MAIL_TEST_MODE=true. Live sending arrives in Phase 5.",
      );
    }

    const body = await readJson(request);
    const { data, fields } = parseInput(testSendSchema, body);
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
    // COMPLETED is allowed here: in test mode a campaign can get more test mail.
    // Paused and stopped campaigns must not send.
    if (["PAUSED", "STOPPED"].includes(campaign.status)) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        `This campaign is ${campaign.status.toLowerCase()}. Import contacts in a new campaign to test again.`,
      );
    }

    const profile = await prisma.senderProfile.findUnique({
      where: { userId: user.id },
      select: {
        fullName: true,
        introText: true,
        postalAddress: true,
        optOutLine: true,
      },
    });
    if (!profile) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Save your sender profile first.", {
        fields: { profile: "Save your sender profile first." },
      });
    }

    const contacts = await prisma.contact.findMany({
      where: {
        campaignId: campaign.id,
        status: "VALID",
        messages: { none: {} },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: data.count,
      select: { id: true, email: true, name: true },
    });
    if (contacts.length === 0) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "No contacts left to test. Import more contacts or create a new campaign.",
      );
    }

    const createdIds = [];
    for (const contact of contacts) {
      const mail = buildTestMail({ profile, contact });
      const message = await prisma.message.create({
        data: {
          campaignId: campaign.id,
          contactId: contact.id,
          userId: user.id,
          subject: mail.subject,
          body: mail.text,
          status: "QUEUED",
          idempotencyKey: `test:${campaign.id}:${contact.id}`,
        },
        select: { id: true },
      });
      createdIds.push(message.id);
    }

    const previousStatus = campaign.status;
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { status: "SENDING" },
    });

    try {
      await enqueueSendJobs(env.redisUrl, createdIds);
    } catch {
      await prisma.message.deleteMany({ where: { id: { in: createdIds } } });
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { status: previousStatus },
      });
      throw new AppError(
        ERROR_CODES.SERVICE_UNAVAILABLE,
        "Queue is not available. Check Redis and try again.",
      );
    }

    await audit(user.id, "CAMPAIGN_TEST_QUEUED", {
      campaignId: campaign.id,
      count: createdIds.length,
    });

    return ok({ queued: createdIds.length });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `test-send:user:${user.id}`, limit: 10, windowSeconds: 60 },
    ],
  },
);
