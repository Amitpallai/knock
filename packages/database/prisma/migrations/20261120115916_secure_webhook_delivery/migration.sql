-- DropIndex
DROP INDEX "WebhookEndpoint_environmentId_idx";

-- DropIndex
DROP INDEX "WebhookEvent_endpointId_status_createdAt_idx";

-- AlterTable
ALTER TABLE "WebhookEndpoint" ADD COLUMN     "lastTriggeredAt" TIMESTAMPTZ(6),
ADD COLUMN     "secretEncrypted" TEXT,
ADD COLUMN     "secretVersion" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "WebhookEvent" ADD COLUMN     "lastAttemptAt" TIMESTAMPTZ(6),
ADD COLUMN     "lastError" VARCHAR(1000),
ADD COLUMN     "processingStartedAt" TIMESTAMPTZ(6),
ADD COLUMN     "responseStatus" INTEGER;

-- CreateIndex
CREATE INDEX "WebhookEndpoint_environmentId_enabled_idx" ON "WebhookEndpoint"("environmentId", "enabled");

-- CreateIndex
CREATE INDEX "WebhookEvent_endpointId_status_nextAttemptAt_idx" ON "WebhookEvent"("endpointId", "status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "WebhookEvent_status_nextAttemptAt_createdAt_idx" ON "WebhookEvent"("status", "nextAttemptAt", "createdAt");

-- CreateIndex
CREATE INDEX "WebhookEvent_processingStartedAt_idx" ON "WebhookEvent"("processingStartedAt");
