CREATE TYPE "OrganizationSsoProtocol" AS ENUM ('OIDC', 'SAML');

CREATE UNIQUE INDEX "Organization_id_environmentId_key"
ON "Organization"("id", "environmentId");

CREATE TABLE "OrganizationSsoConnection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "protocol" "OrganizationSsoProtocol" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "enforceSso" BOOLEAN NOT NULL DEFAULT false,
    "jitProvisioning" BOOLEAN NOT NULL DEFAULT true,
    "oidcIssuer" TEXT,
    "oidcClientId" TEXT,
    "oidcClientSecret" TEXT,
    "samlEntryPoint" TEXT,
    "samlIssuer" TEXT,
    "samlCertificate" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "OrganizationSsoConnection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrganizationSsoConnection_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrganizationSsoConnection_organizationId_key"
ON "OrganizationSsoConnection"("organizationId");
CREATE INDEX "OrganizationSsoConnection_enabled_protocol_idx"
ON "OrganizationSsoConnection"("enabled", "protocol");

CREATE TABLE "OrganizationSsoDomain" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "normalizedDomain" TEXT NOT NULL,
    "verificationTokenHash" TEXT NOT NULL,
    "verifiedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizationSsoDomain_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrganizationSsoDomain_organizationId_environmentId_fkey"
        FOREIGN KEY ("organizationId", "environmentId")
        REFERENCES "Organization"("id", "environmentId")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrganizationSsoDomain_environmentId_normalizedDomain_key"
ON "OrganizationSsoDomain"("environmentId", "normalizedDomain");
CREATE INDEX "OrganizationSsoDomain_organizationId_verifiedAt_idx"
ON "OrganizationSsoDomain"("organizationId", "verifiedAt");

CREATE TABLE "OrganizationScimToken" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMPTZ(6),
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "revokedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizationScimToken_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrganizationScimToken_organizationId_environmentId_fkey"
        FOREIGN KEY ("organizationId", "environmentId")
        REFERENCES "Organization"("id", "environmentId")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "OrganizationScimToken_createdByUserId_environmentId_fkey"
        FOREIGN KEY ("createdByUserId", "environmentId")
        REFERENCES "AuthUser"("id", "environmentId")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrganizationScimToken_tokenHash_key"
ON "OrganizationScimToken"("tokenHash");
CREATE INDEX "OrganizationScimToken_organizationId_revokedAt_expiresAt_idx"
ON "OrganizationScimToken"("organizationId", "revokedAt", "expiresAt");
CREATE INDEX "OrganizationScimToken_createdByUserId_idx"
ON "OrganizationScimToken"("createdByUserId");

CREATE TABLE "OrganizationScimUser" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "OrganizationScimUser_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrganizationScimUser_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "OrganizationScimUser_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "AuthUser"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrganizationScimUser_organizationId_userId_key"
ON "OrganizationScimUser"("organizationId", "userId");
CREATE UNIQUE INDEX "OrganizationScimUser_organizationId_externalId_key"
ON "OrganizationScimUser"("organizationId", "externalId");
CREATE UNIQUE INDEX "OrganizationScimUser_organizationId_userName_key"
ON "OrganizationScimUser"("organizationId", "userName");
CREATE INDEX "OrganizationScimUser_userId_idx"
ON "OrganizationScimUser"("userId");

CREATE TABLE "OrganizationScimGroup" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "OrganizationScimGroup_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrganizationScimGroup_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrganizationScimGroup_organizationId_externalId_key"
ON "OrganizationScimGroup"("organizationId", "externalId");
CREATE INDEX "OrganizationScimGroup_organizationId_displayName_idx"
ON "OrganizationScimGroup"("organizationId", "displayName");

CREATE TABLE "OrganizationScimGroupMember" (
    "groupId" TEXT NOT NULL,
    "scimUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizationScimGroupMember_pkey" PRIMARY KEY ("groupId", "scimUserId"),
    CONSTRAINT "OrganizationScimGroupMember_groupId_fkey"
        FOREIGN KEY ("groupId") REFERENCES "OrganizationScimGroup"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "OrganizationScimGroupMember_scimUserId_fkey"
        FOREIGN KEY ("scimUserId") REFERENCES "OrganizationScimUser"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "OrganizationScimGroupMember_scimUserId_idx"
ON "OrganizationScimGroupMember"("scimUserId");
