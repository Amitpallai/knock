CREATE TYPE "WorkspaceInvitationStatus" AS ENUM (
  'PENDING',
  'ACCEPTED',
  'CANCELED'
);

CREATE TABLE "WorkspaceInvitation" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "normalizedEmail" TEXT NOT NULL,
  "role" "WorkspaceRole" NOT NULL DEFAULT 'DEVELOPER',
  "tokenHash" TEXT NOT NULL,
  "status" "WorkspaceInvitationStatus" NOT NULL DEFAULT 'PENDING',
  "expiresAt" TIMESTAMPTZ(6) NOT NULL,
  "acceptedAt" TIMESTAMPTZ(6),
  "canceledAt" TIMESTAMPTZ(6),
  "invitedByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "WorkspaceInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkspaceInvitation_tokenHash_key"
ON "WorkspaceInvitation"("tokenHash");

CREATE INDEX "WorkspaceInvitation_workspaceId_status_expiresAt_idx"
ON "WorkspaceInvitation"("workspaceId", "status", "expiresAt");

CREATE INDEX "WorkspaceInvitation_normalizedEmail_status_idx"
ON "WorkspaceInvitation"("normalizedEmail", "status");

CREATE INDEX "WorkspaceInvitation_invitedByUserId_idx"
ON "WorkspaceInvitation"("invitedByUserId");

ALTER TABLE "WorkspaceInvitation"
ADD CONSTRAINT "WorkspaceInvitation_workspaceId_fkey"
FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkspaceInvitation"
ADD CONSTRAINT "WorkspaceInvitation_invitedByUserId_fkey"
FOREIGN KEY ("invitedByUserId") REFERENCES "PlatformUser"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
