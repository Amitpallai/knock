ALTER TYPE "VerificationPurpose" ADD VALUE 'EMAIL_OTP';

ALTER TABLE "VerificationToken"
ADD COLUMN "context" JSONB;

CREATE TABLE "AuthPasskey" (
    "id" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "counter" INTEGER NOT NULL DEFAULT 0,
    "transports" JSONB,
    "deviceType" TEXT NOT NULL,
    "backedUp" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL DEFAULT 'Passkey',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(6),

    CONSTRAINT "AuthPasskey_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AuthPasskey_userId_environmentId_fkey"
        FOREIGN KEY ("userId", "environmentId")
        REFERENCES "AuthUser"("id", "environmentId")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AuthPasskey_environmentId_credentialId_key"
ON "AuthPasskey"("environmentId", "credentialId");

CREATE INDEX "AuthPasskey_environmentId_userId_idx"
ON "AuthPasskey"("environmentId", "userId");
