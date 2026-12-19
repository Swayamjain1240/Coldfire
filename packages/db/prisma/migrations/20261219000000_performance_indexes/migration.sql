-- Indexes for hot list pages and follow-up checks.
-- Contact and Campaign lists sort by createdAt and paginate by id.
CREATE INDEX "Contact_campaignId_createdAt_id_idx" ON "Contact"("campaignId", "createdAt", "id");
CREATE INDEX "Campaign_userId_createdAt_id_idx" ON "Campaign"("userId", "createdAt", "id");

-- Campaign detail page reads recent messages by campaign.
CREATE INDEX "Message_campaignId_createdAt_idx" ON "Message"("campaignId", "createdAt");

-- Replies screen reads pending follow-ups by user and due date.
CREATE INDEX "Message_userId_isFollowUp_followUpDueAt_idx" ON "Message"("userId", "isFollowUp", "followUpDueAt");
