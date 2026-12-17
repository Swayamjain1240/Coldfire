import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  buildIntroMail,
  ok,
  parseInput,
  sendSchema,
} from "@coldfire/core";
import { readJson, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { enqueueSendJobs } from "@/lib/queue";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Phase 5: queue the next batch of valid contacts for sending.
// - Works in test mode too: the worker rewrites every recipient to TEST_INBOX.
// - Live mode sends through Resend, and only when the worker has MAIL_TEST_MODE=false
//   and RESEND_API_KEY. The web app never sends mail.
// - Safety limits, warm-up, random gap, domain lock and suppression checks still apply
//   in the worker for every queued message.
// - One message per contact: idempotencyKey is unique to the campaign and contact.
export const POST = route(
  async (request, { user, env, params }) => {
    const { id } = await params;
    if (!UUID_RE.test(String(id ?? ""))) {
      throw new AppError(ERROR_CODES.NOT_FOUND, "Campaign not found.");
    }

    const body = await readJson(request);
    const { data, fields } = parseInput(sendSchema, body);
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
    if (["PAUSED", "STOPPED", "SENDING"].includes(campaign.status)) {
      const message =
        campaign.status === "SENDING"
          ? "This campaign is already sending. Wait for the queue to finish."
          : `This campaign is ${campaign.status.toLowerCase()}. Start a new campaign to send again.`;
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, message);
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
      take: data.limit,
      select: { id: true, email: true, name: true },
    });
    if (contacts.length === 0) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        "No contacts left to send. Import more contacts or create a new campaign.",
      );
    }

    const createdIds = [];
    try {
      for (const contact of contacts) {
        const mail = buildIntroMail({ profile, contact });
        const message = await prisma.message.create({
          data: {
            campaignId: campaign.id,
            contactId: contact.id,
            userId: user.id,
            subject: mail.subject,
            body: mail.text,
            status: "QUEUED",
            idempotencyKey: `send:${campaign.id}:${contact.id}`,
          },
          select: { id: true },
        });
        createdIds.push(message.id);
      }
    } catch (error) {
      if (createdIds.length > 0) {
        await prisma.message.deleteMany({ where: { id: { in: createdIds } } });
      }
      if (error?.code === "P2002") {
        throw new AppError(
          ERROR_CODES.CONFLICT,
          "Campaign mail is already queued. Wait a moment and try again.",
        );
      }
      throw error;
    }

    const previousStatus = campaign.status;
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { status: "SENDING", pausedReason: null },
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

    const remaining = await prisma.contact.count({
      where: {
        campaignId: campaign.id,
        status: "VALID",
        messages: { none: {} },
      },
    });

    const live = !env.mailTestMode;
    await audit(user.id, "CAMPAIGN_SEND_QUEUED", {
      campaignId: campaign.id,
      count: createdIds.length,
      live,
    });

    return ok({ queued: createdIds.length, remaining, live });
  },
  {
    auth: "required",
    csrf: true,
    rateLimits: (request, { user }) => [
      { key: `send:user:${user.id}`, limit: 10, windowSeconds: 60 },
    ],
  },
);
