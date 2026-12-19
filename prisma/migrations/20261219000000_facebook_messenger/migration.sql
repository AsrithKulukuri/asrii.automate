-- Additive, reversible migration for Facebook Messenger & Page Comment Automation
-- Safe for production: preserves all existing Instagram data and constraints.

-- 1. Platform columns on existing tables (defaulting existing records to INSTAGRAM)
ALTER TABLE "asrii"."connected_accounts" ADD COLUMN IF NOT EXISTS "platform" TEXT NOT NULL DEFAULT 'INSTAGRAM';

ALTER TABLE "asrii"."workflows" ADD COLUMN IF NOT EXISTS "platform" TEXT NOT NULL DEFAULT 'INSTAGRAM';
ALTER TABLE "asrii"."workflows" ADD COLUMN IF NOT EXISTS "facebookPageId" TEXT;

ALTER TABLE "asrii"."workflow_executions" ADD COLUMN IF NOT EXISTS "platform" TEXT NOT NULL DEFAULT 'INSTAGRAM';

ALTER TABLE "asrii"."webhook_events" ADD COLUMN IF NOT EXISTS "platform" TEXT NOT NULL DEFAULT 'INSTAGRAM';

ALTER TABLE "asrii"."contacts" ADD COLUMN IF NOT EXISTS "platform" TEXT NOT NULL DEFAULT 'INSTAGRAM';
ALTER TABLE "asrii"."contacts" ADD COLUMN IF NOT EXISTS "pageId" TEXT;

ALTER TABLE "asrii"."message_logs" ADD COLUMN IF NOT EXISTS "platform" TEXT NOT NULL DEFAULT 'INSTAGRAM';
ALTER TABLE "asrii"."message_logs" ADD COLUMN IF NOT EXISTS "facebookPageId" TEXT;

-- 2. New Table: Facebook Page connections (independent from Instagram Professional accounts)
CREATE TABLE IF NOT EXISTS "asrii"."facebook_pages" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "pageName" TEXT NOT NULL,
    "pageCategory" TEXT,
    "pictureUrl" TEXT,
    "encryptedAccessToken" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "authTag" TEXT NOT NULL,
    "tokenExpiresAt" TIMESTAMP(3),
    "scopes" TEXT NOT NULL DEFAULT 'pages_messaging,pages_manage_metadata,pages_show_list,pages_read_engagement',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "healthStatus" TEXT NOT NULL DEFAULT 'HEALTHY',
    "isDeveloperToken" BOOLEAN NOT NULL DEFAULT false,
    "webhookSubscribed" BOOLEAN NOT NULL DEFAULT false,
    "subscribedFields" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "facebook_pages_pkey" PRIMARY KEY ("id")
);

-- 3. New Table: Messenger Conversation state (24h window tracking, welcome & handover state)
CREATE TABLE IF NOT EXISTS "asrii"."messenger_conversations" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "senderPsid" TEXT NOT NULL,
    "senderName" TEXT,
    "lastUserMessageAt" TIMESTAMP(3),
    "lastBotReplyAt" TIMESTAMP(3),
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "handedOverToHuman" BOOLEAN NOT NULL DEFAULT false,
    "handoverReason" TEXT,
    "handedOverAt" TIMESTAMP(3),
    "tags" TEXT NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "messenger_conversations_pkey" PRIMARY KEY ("id")
);

-- 4. Indexes and Unique Constraints
CREATE UNIQUE INDEX IF NOT EXISTS "facebook_pages_workspaceId_pageId_key" ON "asrii"."facebook_pages"("workspaceId", "pageId");
CREATE INDEX IF NOT EXISTS "facebook_pages_pageId_isActive_idx" ON "asrii"."facebook_pages"("pageId", "isActive");

CREATE UNIQUE INDEX IF NOT EXISTS "messenger_conversations_workspaceId_pageId_senderPsid_key" ON "asrii"."messenger_conversations"("workspaceId", "pageId", "senderPsid");
CREATE INDEX IF NOT EXISTS "messenger_conversations_pageId_senderPsid_idx" ON "asrii"."messenger_conversations"("pageId", "senderPsid");

CREATE INDEX IF NOT EXISTS "workflows_workspaceId_platform_isActive_idx" ON "asrii"."workflows"("workspaceId", "platform", "isActive");
CREATE INDEX IF NOT EXISTS "workflow_executions_workflowId_platform_createdAt_idx" ON "asrii"."workflow_executions"("workflowId", "platform", "createdAt");
CREATE INDEX IF NOT EXISTS "webhook_events_workspaceId_platform_createdAt_idx" ON "asrii"."webhook_events"("workspaceId", "platform", "createdAt");
CREATE INDEX IF NOT EXISTS "contacts_workspaceId_platform_idx" ON "asrii"."contacts"("workspaceId", "platform");
CREATE INDEX IF NOT EXISTS "message_logs_workspaceId_platform_sentAt_idx" ON "asrii"."message_logs"("workspaceId", "platform", "sentAt");

-- 5. Foreign Keys
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'facebook_pages_workspaceId_fkey') THEN
        ALTER TABLE "asrii"."facebook_pages" ADD CONSTRAINT "facebook_pages_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "asrii"."workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messenger_conversations_workspaceId_fkey') THEN
        ALTER TABLE "asrii"."messenger_conversations" ADD CONSTRAINT "messenger_conversations_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "asrii"."workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workflows_facebookPageId_fkey') THEN
        ALTER TABLE "asrii"."workflows" ADD CONSTRAINT "workflows_facebookPageId_fkey" FOREIGN KEY ("facebookPageId") REFERENCES "asrii"."facebook_pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
