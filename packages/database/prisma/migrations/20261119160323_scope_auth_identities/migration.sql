BEGIN;

-- Add environmentId as nullable first so existing rows can be backfilled.
ALTER TABLE "AuthIdentity"
ADD COLUMN "environmentId" TEXT;

-- Derive each identity's environment from its existing user relation.
UPDATE "AuthIdentity" AS ai
SET "environmentId" = auth_user."environmentId"
FROM "AuthUser" AS auth_user
WHERE ai."userId" = auth_user."id";

-- Abort safely if any identity could not be associated with a user environment.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "AuthIdentity"
        WHERE "environmentId" IS NULL
    ) THEN
        RAISE EXCEPTION
            'AuthIdentity environment backfill failed: one or more rows have no environmentId';
    END IF;
END
$$;

-- Enforce the required environment after successful backfill.
ALTER TABLE "AuthIdentity"
ALTER COLUMN "environmentId" SET NOT NULL;

-- Replace the previous global identity uniqueness and user index.
ALTER TABLE "AuthIdentity"
DROP CONSTRAINT "AuthIdentity_userId_fkey";

DROP INDEX "AuthIdentity_provider_providerUserId_key";
DROP INDEX "AuthIdentity_userId_idx";

-- Add environment-scoped indexes.
CREATE INDEX "AuthIdentity_userId_environmentId_idx"
ON "AuthIdentity"("userId", "environmentId");

CREATE UNIQUE INDEX "AuthIdentity_environmentId_provider_providerUserId_key"
ON "AuthIdentity"("environmentId", "provider", "providerUserId");

-- Support the composite foreign key.
CREATE UNIQUE INDEX "AuthUser_id_environmentId_key"
ON "AuthUser"("id", "environmentId");

-- Guarantee that an identity and its user belong to the same environment.
ALTER TABLE "AuthIdentity"
ADD CONSTRAINT "AuthIdentity_userId_environmentId_fkey"
FOREIGN KEY ("userId", "environmentId")
REFERENCES "AuthUser"("id", "environmentId")
ON DELETE CASCADE
ON UPDATE CASCADE;

COMMIT;