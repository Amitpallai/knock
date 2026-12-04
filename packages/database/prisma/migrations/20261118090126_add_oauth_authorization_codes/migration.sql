-- CreateTable
CREATE TABLE "OAuthRedirectUri" (
    "id" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "uri" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthRedirectUri_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthAuthorizationCode" (
    "id" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "codeChallengeMethod" TEXT NOT NULL DEFAULT 'S256',
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "consumedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthAuthorizationCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OAuthRedirectUri_environmentId_idx" ON "OAuthRedirectUri"("environmentId");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthRedirectUri_environmentId_uri_key" ON "OAuthRedirectUri"("environmentId", "uri");

-- CreateIndex
CREATE UNIQUE INDEX "AuthAuthorizationCode_codeHash_key" ON "AuthAuthorizationCode"("codeHash");

-- CreateIndex
CREATE INDEX "AuthAuthorizationCode_environmentId_expiresAt_idx" ON "AuthAuthorizationCode"("environmentId", "expiresAt");

-- CreateIndex
CREATE INDEX "AuthAuthorizationCode_sessionId_idx" ON "AuthAuthorizationCode"("sessionId");

-- CreateIndex
CREATE INDEX "AuthAuthorizationCode_userId_idx" ON "AuthAuthorizationCode"("userId");

-- AddForeignKey
ALTER TABLE "OAuthRedirectUri" ADD CONSTRAINT "OAuthRedirectUri_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthAuthorizationCode" ADD CONSTRAINT "AuthAuthorizationCode_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthAuthorizationCode" ADD CONSTRAINT "AuthAuthorizationCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthAuthorizationCode" ADD CONSTRAINT "AuthAuthorizationCode_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AuthSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
