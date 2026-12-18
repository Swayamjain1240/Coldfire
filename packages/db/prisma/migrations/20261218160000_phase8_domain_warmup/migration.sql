-- Phase 8: warm-up start date and the DNS gate result cache.
-- Additive migration only.

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN "warmupStartedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "DomainCheck" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL DEFAULT false,
    "spf" BOOLEAN NOT NULL DEFAULT false,
    "dkim" BOOLEAN NOT NULL DEFAULT false,
    "dmarc" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DomainCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DomainCheck_userId_domain_key" ON "DomainCheck"("userId", "domain");

-- CreateIndex
CREATE INDEX "DomainCheck_userId_checkedAt_idx" ON "DomainCheck"("userId", "checkedAt");

-- AddForeignKey
ALTER TABLE "DomainCheck" ADD CONSTRAINT "DomainCheck_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
