CREATE UNIQUE INDEX "OrganizationInvitation_one_pending_per_org_email"
ON "OrganizationInvitation" ("organizationId", "normalizedEmail")
WHERE "status" = 'PENDING';