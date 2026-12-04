CREATE TABLE "PlatformVerificationToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "consumedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformVerificationToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlatformVerificationToken_tokenHash_key"
ON "PlatformVerificationToken"("tokenHash");

CREATE INDEX "PlatformVerificationToken_userId_expiresAt_idx"
ON "PlatformVerificationToken"("userId", "expiresAt");

ALTER TABLE "PlatformVerificationToken"
ADD CONSTRAINT "PlatformVerificationToken_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "PlatformUser"("id")
ON DELETE CASCADE ON UPDATE CASCADE;