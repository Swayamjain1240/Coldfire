-- Account delete: global do-not-contact list that survives user deletion.
-- Additive migration only.

-- CreateTable
CREATE TABLE "DoNotContact" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'ACCOUNT_DELETED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoNotContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DoNotContact_email_key" ON "DoNotContact"("email");

-- CreateIndex
CREATE INDEX "DoNotContact_createdAt_idx" ON "DoNotContact"("createdAt");
