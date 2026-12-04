ALTER TABLE "Workspace"
  ADD COLUMN "deletionScheduledAt" TIMESTAMPTZ(6),
  ADD COLUMN "deletionScheduledById" TEXT;

CREATE INDEX "Workspace_deletionScheduledAt_idx"
  ON "Workspace"("deletionScheduledAt");
