import { prisma } from "@coldfire/db";
import {
  AppError,
  ERROR_CODES,
  ok,
  parseInput,
  replyListSchema,
} from "@coldfire/core";
import { route } from "@/lib/api";

// Phase 7: list classified replies for the signed-in user.
// Supports label filter and cursor pagination. Owner scoped.
export const GET = route(
  async (request, { user }) => {
    const query = Object.fromEntries(request.nextUrl.searchParams.entries());
    const { data, fields } = parseInput(replyListSchema, query);
    if (fields) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the query and try again.", { fields });
    }

    const rows = await prisma.reply.findMany({
      where: {
        userId: user.id,
        ...(data.label ? { label: data.label } : {}),
      },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      take: data.limit + 1,
      ...(data.cursor ? { cursor: { id: data.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        label: true,
        fromEmail: true,
        subject: true,
        text: true,
        isOptOut: true,
        receivedAt: true,
        messageId: true,
        message: {
          select: {
            id: true,
            status: true,
            contactId: true,
            isFollowUp: true,
            followUpDueAt: true,
            followUpSentAt: true,
            followUpDisabled: true,
            contact: { select: { name: true, email: true } },
            campaign: { select: { id: true, name: true } },
          },
        },
      },
    });

    const hasMore = rows.length > data.limit;
    const page = hasMore ? rows.slice(0, data.limit) : rows;
    const items = page.map((row) => ({
      id: row.id,
      label: row.label,
      fromEmail: row.fromEmail,
      subject: row.subject,
      text: row.text,
      isOptOut: row.isOptOut,
      receivedAt: row.receivedAt,
      messageId: row.messageId,
      messageStatus: row.message.status,
      contactName: row.message.contact?.name ?? null,
      campaignId: row.message.campaign?.id ?? null,
      campaignName: row.message.campaign?.name ?? null,
      followUpDueAt: row.message.followUpDueAt,
      followUpSentAt: row.message.followUpSentAt,
      followUpDisabled: row.message.followUpDisabled,
      isFollowUp: row.message.isFollowUp,
    }));

    return ok({
      items,
      nextCursor: hasMore ? page[page.length - 1].id : null,
    });
  },
  {
    auth: "required",
    rateLimits: (request, { user }) => [
      { key: `replies-list:user:${user.id}`, limit: 60, windowSeconds: 60 },
    ],
  },
);
