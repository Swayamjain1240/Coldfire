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
import { checkSenderDomainGate } from "@/lib/dns-check";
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

    // Phase 8: live sending needs a passing DNS gate for the sender domain.
    // Test mode never calls DNS: every mail goes to TEST_INBOX.
    if (!env.mailTestMode) {
      const gate = await checkSenderDomainGate({ env });
      if (!gate.ok) {
        await audit(user.id, "CAMPAIGN_SEND_BLOCKED_DNS", {
          campaignId: campaign.id,
          domain: gate.domain,
          missing: gate.missing,
        });
        throw new AppError(
          ERROR_CODES.VALIDATION_FAILED,
          `DNS gate failed for ${gate.domain || "the sender domain"}. Open the Domain screen and add the missing records.`,
          { fields: { domain: gate.missing?.join(", ") || "DNS gate failed." } },
        );
      }
    }

    // Phase 6: approved drafts go first. Their text is already checked and approved.
    const approved = await prisma.message.findMany({
      where: { campaignId: campaign.id, status: "APPROVED" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: data.limit,
      select: { id: true },
    });
    if (approved.length > 0) {
      const approvedIds = approved.map((message) => message.id);
      const previousStatus = campaign.status;
      const claimed = await prisma.message.updateMany({
        where: { id: { in: approvedIds }, status: "APPROVED" },
        data: { status: "QUEUED" },
      });
      if (claimed.count === 0) {
        throw new AppError(
          ERROR_CODES.CONFLICT,
          "Campaign mail is already queued. Wait a moment and try again.",
        );
      }

      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { status: "SENDING", pausedReason: null },
      });

      try {
        await enqueueSendJobs(env.redisUrl, approvedIds);
      } catch {
        await prisma.message.updateMany({
          where: { id: { in: approvedIds }, status: "QUEUED" },
          data: { status: "APPROVED" },
        });
        await prisma.campaign.update({
          where: { id: campaign.id },
          data: { status: previousStatus },
        });
        throw new AppError(
          ERROR_CODES.SERVICE_UNAVAILABLE,
          "Queue is not available. Check Redis and try again.",
        );
      }

      const [remainingApproved, remainingNew] = await Promise.all([
        prisma.message.count({ where: { campaignId: campaign.id, status: "APPROVED" } }),
        prisma.contact.count({
          where: { campaignId: campaign.id, status: "VALID", messages: { none: {} } },
        }),
      ]);
      const live = !env.mailTestMode;
      await audit(user.id, "CAMPAIGN_SEND_QUEUED", {
        campaignId: campaign.id,
        count: approvedIds.length,
        live,
        approved: true,
      });
      return ok({
        queued: approvedIds.length,
        remaining: remainingApproved + remainingNew,
        live,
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
