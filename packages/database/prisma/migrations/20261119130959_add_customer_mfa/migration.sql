-- CreateTable
CREATE TABLE "AuthMfaCredential" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "encryptedSecret" TEXT,
    "pendingEncryptedSecret" TEXT,
    "pendingExpiresAt" TIMESTAMPTZ(6),
    "enabledAt" TIMESTAMPTZ(6),
    "lastUsedStep" INTEGER,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "AuthMfaCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthMfaRecoveryCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthMfaRecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthMfaChallenge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "consumedAt" TIMESTAMPTZ(6),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthMfaChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuthMfaCredential_userId_key" ON "AuthMfaCredential"("userId");

-- CreateIndex
CREATE INDEX "AuthMfaRecoveryCode_userId_usedAt_idx" ON "AuthMfaRecoveryCode"("userId", "usedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AuthMfaRecoveryCode_userId_codeHash_key" ON "AuthMfaRecoveryCode"("userId", "codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "AuthMfaChallenge_tokenHash_key" ON "AuthMfaChallenge"("tokenHash");

-- CreateIndex
CREATE INDEX "AuthMfaChallenge_userId_expiresAt_idx" ON "AuthMfaChallenge"("userId", "expiresAt");

-- AddForeignKey
ALTER TABLE "AuthMfaCredential" ADD CONSTRAINT "AuthMfaCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthMfaRecoveryCode" ADD CONSTRAINT "AuthMfaRecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthMfaChallenge" ADD CONSTRAINT "AuthMfaChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
