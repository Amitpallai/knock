ALTER TABLE "WebhookEvent"
  ADD COLUMN "replayOfId" TEXT;

CREATE TABLE "WebhookDeliveryAttempt" (
  "id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "requestBody" TEXT,
  "requestHeaders" JSONB,
  "responseBody" TEXT,
  "responseHeaders" JSONB,
  "responseStatus" INTEGER,
  "durationMs" INTEGER,
  "error" VARCHAR(1000),
  "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(6),
  CONSTRAINT "WebhookDeliveryAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WebhookEvent_replayOfId_idx" ON "WebhookEvent"("replayOfId");
CREATE INDEX "WebhookDeliveryAttempt_eventId_startedAt_idx"
  ON "WebhookDeliveryAttempt"("eventId", "startedAt");
CREATE INDEX "WebhookDeliveryAttempt_startedAt_idx"
  ON "WebhookDeliveryAttempt"("startedAt");

ALTER TABLE "WebhookEvent"
  ADD CONSTRAINT "WebhookEvent_replayOfId_fkey"
  FOREIGN KEY ("replayOfId") REFERENCES "WebhookEvent"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WebhookDeliveryAttempt"
  ADD CONSTRAINT "WebhookDeliveryAttempt_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "WebhookEvent"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
