ALTER TABLE "Environment"
  ADD COLUMN "analyticsRetentionDays" INTEGER NOT NULL DEFAULT 90;

CREATE TABLE "AuthAnalyticsEvent" (
  "id" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "eventType" VARCHAR(50) NOT NULL,
  "outcome" VARCHAR(20) NOT NULL,
  "source" VARCHAR(50) NOT NULL,
  "userId" TEXT,
  "durationMs" INTEGER,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuthAnalyticsEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AuthAnalyticsEvent_env_event_outcome_createdAt_idx"
  ON "AuthAnalyticsEvent"("environmentId", "eventType", "outcome", "createdAt");
CREATE INDEX "AuthAnalyticsEvent_env_user_createdAt_idx"
  ON "AuthAnalyticsEvent"("environmentId", "userId", "createdAt");

ALTER TABLE "AuthAnalyticsEvent"
  ADD CONSTRAINT "AuthAnalyticsEvent_environmentId_fkey"
  FOREIGN KEY ("environmentId") REFERENCES "Environment"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
