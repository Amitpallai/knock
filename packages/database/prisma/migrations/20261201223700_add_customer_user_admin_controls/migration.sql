ALTER TABLE "AuthUser"
ADD COLUMN "deletedAt" TIMESTAMPTZ(6);

ALTER TABLE "AuthUser"
ADD COLUMN "disabledBeforeDeletionAt" TIMESTAMPTZ(6);

CREATE INDEX "AuthUser_environmentId_deletedAt_idx"
ON "AuthUser"("environmentId", "deletedAt");

ALTER TABLE "AuditLog"
ADD COLUMN "actorPlatformUserId" TEXT;

CREATE INDEX "AuditLog_environmentId_resourceType_resourceId_createdAt_idx"
ON "AuditLog"("environmentId", "resourceType", "resourceId", "createdAt");

CREATE INDEX "AuditLog_actorPlatformUserId_idx"
ON "AuditLog"("actorPlatformUserId");

CREATE TABLE "AdminImpersonation" (
    "id" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "actorPlatformUserId" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "sessionId" TEXT,
    "reason" TEXT NOT NULL,
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "endedAt" TIMESTAMPTZ(6),
    CONSTRAINT "AdminImpersonation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdminImpersonation_sessionId_key"
ON "AdminImpersonation"("sessionId");

CREATE INDEX "AdminImpersonation_environmentId_targetUserId_startedAt_idx"
ON "AdminImpersonation"("environmentId", "targetUserId", "startedAt");

CREATE INDEX "AdminImpersonation_actorPlatformUserId_endedAt_expiresAt_idx"
ON "AdminImpersonation"("actorPlatformUserId", "endedAt", "expiresAt");

ALTER TABLE "AdminImpersonation"
ADD CONSTRAINT "AdminImpersonation_environmentId_fkey"
FOREIGN KEY ("environmentId") REFERENCES "Environment"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
