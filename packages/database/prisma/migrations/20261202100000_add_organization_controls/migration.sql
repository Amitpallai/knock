CREATE TYPE "OrganizationDomainInvitationPolicy" AS ENUM ('ANY_EMAIL', 'VERIFIED_DOMAINS_ONLY');

ALTER TABLE "Organization"
  ADD COLUMN "domainAutoJoinEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "domainInvitationPolicy" "OrganizationDomainInvitationPolicy" NOT NULL DEFAULT 'ANY_EMAIL',
  ADD COLUMN "requireVerifiedEmail" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "requireMfa" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sessionMaxLifetimeSeconds" INTEGER,
  ADD COLUMN "sessionIdleTimeoutSeconds" INTEGER;

CREATE TABLE "OrganizationCustomRole" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "permissions" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "OrganizationCustomRole_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "OrganizationMember"
  ADD COLUMN "customRoleId" TEXT;

ALTER TABLE "OrganizationInvitation"
  ADD COLUMN "customRoleId" TEXT;

CREATE UNIQUE INDEX "OrganizationCustomRole_organizationId_key_key"
  ON "OrganizationCustomRole"("organizationId", "key");
CREATE INDEX "OrganizationCustomRole_organizationId_name_idx"
  ON "OrganizationCustomRole"("organizationId", "name");
CREATE INDEX "OrganizationMember_customRoleId_idx"
  ON "OrganizationMember"("customRoleId");
CREATE INDEX "OrganizationInvitation_customRoleId_idx"
  ON "OrganizationInvitation"("customRoleId");

ALTER TABLE "OrganizationCustomRole"
  ADD CONSTRAINT "OrganizationCustomRole_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrganizationMember"
  ADD CONSTRAINT "OrganizationMember_customRoleId_fkey"
  FOREIGN KEY ("customRoleId") REFERENCES "OrganizationCustomRole"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OrganizationInvitation"
  ADD CONSTRAINT "OrganizationInvitation_customRoleId_fkey"
  FOREIGN KEY ("customRoleId") REFERENCES "OrganizationCustomRole"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
