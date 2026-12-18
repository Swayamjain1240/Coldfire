-- CreateEnum
CREATE TYPE "ReplyLabel" AS ENUM ('INTERESTED', 'NOT_NOW', 'NO', 'AUTO_REPLY', 'UNCLEAR');

-- AlterEnum
ALTER TYPE "EventType" ADD VALUE 'REPLY_LABELED';
ALTER TYPE "EventType" ADD VALUE 'FOLLOWUP_QUEUED';
ALTER TYPE "EventType" ADD VALUE 'FOLLOWUP_CANCELLED';
ALTER TYPE "EventType" ADD VALUE 'FOLLOWUP_DISABLED';

-- AlterTable
ALTER TABLE "Message"
ADD COLUMN "replyLabel" "ReplyLabel",
ADD COLUMN "replyAt" TIMESTAMP(3),
ADD COLUMN "repliedAt" TIMESTAMP(3),
ADD COLUMN "followUpDueAt" TIMESTAMP(3),
ADD COLUMN "followUpSentAt" TIMESTAMP(3),
ADD COLUMN "followUpDisabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "isFollowUp" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Message_followUpDueAt_idx" ON "Message"("followUpDueAt");
CREATE INDEX "Message_userId_isFollowUp_idx" ON "Message"("userId", "isFollowUp");

-- CreateTable
CREATE TABLE "Reply" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fromEmail" TEXT NOT NULL,
    "subject" TEXT,
    "text" TEXT NOT NULL,
    "label" "ReplyLabel" NOT NULL DEFAULT 'UNCLEAR',
    "isOptOut" BOOLEAN NOT NULL DEFAULT false,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "externalKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Reply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Reply_externalKey_key" ON "Reply"("externalKey");
CREATE INDEX "Reply_userId_receivedAt_idx" ON "Reply"("userId", "receivedAt");
CREATE INDEX "Reply_messageId_idx" ON "Reply"("messageId");

-- AddForeignKey
ALTER TABLE "Reply" ADD CONSTRAINT "Reply_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Reply" ADD CONSTRAINT "Reply_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
