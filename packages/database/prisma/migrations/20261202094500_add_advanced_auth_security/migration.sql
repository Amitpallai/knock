ALTER TABLE "Environment"
  ADD COLUMN "passwordBreachProtectionEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "bruteForceProtectionEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "suspiciousLoginProtectionEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "loginNotificationsEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "trustedDevicesEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "impossibleTravelEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "ipReputationProtectionEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "botProtectionEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "adaptiveMfaEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "adaptiveMfaRiskThreshold" INTEGER NOT NULL DEFAULT 70,
  ADD COLUMN "requireHardwareSecurityKey" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "webauthnResidentKeyPolicy" VARCHAR NOT NULL DEFAULT 'required',
  ADD COLUMN "webauthnUserVerificationPolicy" VARCHAR NOT NULL DEFAULT 'required';

CREATE TABLE "AuthLoginEvent" (
  "id" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "userId" TEXT,
  "ipAddress" VARCHAR,
  "userAgent" VARCHAR,
  "outcome" VARCHAR(20) NOT NULL,
  "riskScore" INTEGER NOT NULL DEFAULT 0,
  "suspicious" BOOLEAN NOT NULL DEFAULT false,
  "impossibleTravel" BOOLEAN NOT NULL DEFAULT false,
  "trustedDevice" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuthLoginEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuthTrustedDevice" (
  "id" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "fingerprintHash" VARCHAR(64) NOT NULL,
  "name" VARCHAR NOT NULL DEFAULT 'Trusted device',
  "trustedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMPTZ(6),
  CONSTRAINT "AuthTrustedDevice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuthBlockedIp" (
  "id" TEXT NOT NULL,
  "environmentId" TEXT NOT NULL,
  "ipAddress" VARCHAR(45) NOT NULL,
  "reason" TEXT NOT NULL,
  "blockedUntil" TIMESTAMPTZ(6),
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuthBlockedIp_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "AuthLoginEvent"
  ADD CONSTRAINT "AuthLoginEvent_environmentId_fkey"
  FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "AuthLoginEvent_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AuthTrustedDevice"
  ADD CONSTRAINT "AuthTrustedDevice_environmentId_fkey"
  FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "AuthTrustedDevice_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "AuthUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AuthBlockedIp"
  ADD CONSTRAINT "AuthBlockedIp_environmentId_fkey"
  FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "AuthLoginEvent_environmentId_createdAt_idx" ON "AuthLoginEvent"("environmentId", "createdAt");
CREATE INDEX "AuthLoginEvent_environmentId_userId_createdAt_idx" ON "AuthLoginEvent"("environmentId", "userId", "createdAt");
CREATE INDEX "AuthLoginEvent_environmentId_suspicious_createdAt_idx" ON "AuthLoginEvent"("environmentId", "suspicious", "createdAt");
CREATE UNIQUE INDEX "AuthTrustedDevice_environmentId_userId_fingerprintHash_key" ON "AuthTrustedDevice"("environmentId", "userId", "fingerprintHash");
CREATE INDEX "AuthTrustedDevice_environmentId_userId_revokedAt_idx" ON "AuthTrustedDevice"("environmentId", "userId", "revokedAt");
CREATE UNIQUE INDEX "AuthBlockedIp_environmentId_ipAddress_key" ON "AuthBlockedIp"("environmentId", "ipAddress");
CREATE INDEX "AuthBlockedIp_environmentId_blockedUntil_idx" ON "AuthBlockedIp"("environmentId", "blockedUntil");
