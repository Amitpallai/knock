import { createHash, randomBytes } from "node:crypto";
import { domainToASCII } from "node:url";
import { resolveTxt } from "node:dns/promises";
import { prisma } from "database";
import { decryptSsoSecret, encryptSsoSecret } from "./sso-encryption";
import {
  requireOrganizationPermission,
  type OrganizationPermission,
  writeOrganizationAudit,
} from "./organization-admin";

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export class OrganizationSsoError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "DOMAIN_CONFLICT"
      | "DOMAIN_UNVERIFIED"
      | "CONFIGURATION_INVALID"
      | "SSO_REQUIRED",
  ) {
    super(message);
    this.name = "OrganizationSsoError";
  }
}

function requiredId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
    throw new OrganizationSsoError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }

  return value.trim();
}

function normalizeDomain(value: string): string {
  if (typeof value !== "string" || value.length > 253) {
    throw new OrganizationSsoError(
      "A valid domain is required.",
      "INVALID_INPUT",
    );
  }

  const domain = domainToASCII(value.trim().replace(/\.$/, "").toLowerCase());

  if (
    !domain ||
    domain.length > 253 ||
    domain.includes("*") ||
    !domain.includes(".") ||
    domain
      .split(".")
      .some(
        (label) =>
          !label ||
          label.length > 63 ||
          !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
      )
  ) {
    throw new OrganizationSsoError(
      "A valid domain is required.",
      "INVALID_INPUT",
    );
  }

  return domain;
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isLocalhost(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost");
}

function validateProviderUrl(value: string, label: string): string {
  if (typeof value !== "string" || value.length > 2048) {
    throw new OrganizationSsoError(
      `A valid ${label} URL is required.`,
      "INVALID_INPUT",
    );
  }

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new OrganizationSsoError(
      `A valid ${label} URL is required.`,
      "INVALID_INPUT",
    );
  }

  const allowLocalHttp =
    process.env.NODE_ENV !== "production" && isLocalhost(url.hostname);

  if (
    (url.protocol !== "https:" &&
      !(allowLocalHttp && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new OrganizationSsoError(
      `${label} must use HTTPS and cannot contain credentials, query parameters, or a fragment.`,
      "INVALID_INPUT",
    );
  }

  return value.trim();
}

async function getManager(
  tx: Transaction,
  environmentId: string,
  organizationId: string,
  userId: string,
  permission: OrganizationPermission,
) {
  return requireOrganizationPermission(tx, {
    environmentId,
    organizationId,
    userId,
    permission,
  });
}

export async function getOrganizationSsoConfiguration(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  return prisma.$transaction(async (tx) => {
    await getManager(tx, environmentId, organizationId, userId, "security.manage");

    const connection = await tx.organizationSsoConnection.findFirst({
      where: {
        organizationId,
        organization: { environmentId },
      },
      select: {
        id: true,
        protocol: true,
        enabled: true,
        enforceSso: true,
        jitProvisioning: true,
        oidcIssuer: true,
        oidcClientId: true,
        oidcClientSecret: true,
        samlEntryPoint: true,
        samlIssuer: true,
        samlCertificate: true,
        updatedAt: true,
      },
    });

    const domains = await tx.organizationSsoDomain.findMany({
      where: { organizationId, environmentId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        normalizedDomain: true,
        verifiedAt: true,
        createdAt: true,
      },
    });

    if (!connection) {
      return { connection: null, domains };
    }

    const { oidcClientSecret, samlCertificate, ...safeConnection } = connection;

    return {
      connection: {
        ...safeConnection,
        hasOidcClientSecret: Boolean(oidcClientSecret),
        hasSamlCertificate: Boolean(samlCertificate),
      },
      domains,
    };
  });
}

export async function configureOrganizationSso(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  protocol: "OIDC" | "SAML";
  enabled: boolean;
  enforceSso: boolean;
  jitProvisioning: boolean;
  oidcIssuer?: string;
  oidcClientId?: string;
  oidcClientSecret?: string;
  samlEntryPoint?: string;
  samlIssuer?: string;
  samlCertificate?: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  let oidcIssuer: string | null = null;
  let oidcClientId: string | null = null;
  let oidcClientSecret: string | null = null;
  let samlEntryPoint: string | null = null;
  let samlIssuer: string | null = null;
  let samlCertificate: string | null = null;

  if (input.protocol === "OIDC") {
    if (!input.oidcIssuer || !input.oidcClientId?.trim()) {
      throw new OrganizationSsoError(
        "An OIDC issuer and client ID are required.",
        "CONFIGURATION_INVALID",
      );
    }

    oidcIssuer = validateProviderUrl(input.oidcIssuer, "OIDC issuer");
    oidcClientId = input.oidcClientId.trim();

    if (oidcClientId.length > 512) {
      throw new OrganizationSsoError(
        "The OIDC client ID is too long.",
        "INVALID_INPUT",
      );
    }

    if (input.oidcClientSecret?.trim()) {
      if (input.oidcClientSecret.length > 4096) {
        throw new OrganizationSsoError(
          "The OIDC client secret is too long.",
          "INVALID_INPUT",
        );
      }
      oidcClientSecret = encryptSsoSecret(input.oidcClientSecret);
    }
  } else if (input.protocol === "SAML") {
    if (!input.samlEntryPoint || !input.samlIssuer?.trim()) {
      throw new OrganizationSsoError(
        "A SAML sign-in URL and IdP issuer are required.",
        "CONFIGURATION_INVALID",
      );
    }

    samlEntryPoint = validateProviderUrl(input.samlEntryPoint, "SAML sign-in");
    samlIssuer = input.samlIssuer.trim();

    if (samlIssuer.length > 512) {
      throw new OrganizationSsoError(
        "The SAML issuer is invalid.",
        "CONFIGURATION_INVALID",
      );
    }

    if (input.samlCertificate?.trim()) {
      samlCertificate = input.samlCertificate.trim();
      if (
        samlCertificate.length > 16_384 ||
        !/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(
          samlCertificate,
        )
      ) {
        throw new OrganizationSsoError(
          "The SAML signing certificate is invalid.",
          "CONFIGURATION_INVALID",
        );
      }
    }
  } else {
    throw new OrganizationSsoError(
      "Unsupported SSO protocol.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    await getManager(tx, environmentId, organizationId, userId, "security.manage");

    const current = await tx.organizationSsoConnection.findUnique({
      where: { organizationId },
      select: {
        id: true,
        oidcClientSecret: true,
        samlCertificate: true,
      },
    });

    if (input.protocol === "OIDC" && !oidcClientSecret) {
      oidcClientSecret = current?.oidcClientSecret ?? null;
    }

    if (input.enabled && input.protocol === "OIDC" && !oidcClientSecret) {
      throw new OrganizationSsoError(
        "An OIDC client secret is required before enabling SSO.",
        "CONFIGURATION_INVALID",
      );
    }

    if (input.protocol === "SAML" && !samlCertificate) {
      samlCertificate = current?.samlCertificate ?? null;
    }

    if (input.enabled && input.protocol === "SAML" && !samlCertificate) {
      throw new OrganizationSsoError(
        "A SAML signing certificate is required before enabling SSO.",
        "CONFIGURATION_INVALID",
      );
    }

    if (input.enforceSso) {
      if (!input.enabled) {
        throw new OrganizationSsoError(
          "Enable SSO before enforcing it.",
          "CONFIGURATION_INVALID",
        );
      }

      const verifiedDomainCount = await tx.organizationSsoDomain.count({
        where: {
          organizationId,
          environmentId,
          verifiedAt: { not: null },
        },
      });

      if (verifiedDomainCount === 0) {
        throw new OrganizationSsoError(
          "Verify at least one email domain before enforcing SSO.",
          "DOMAIN_UNVERIFIED",
        );
      }
    }

    const data = {
      protocol: input.protocol,
      enabled: input.enabled,
      enforceSso: input.enforceSso,
      jitProvisioning: input.jitProvisioning,
      oidcIssuer,
      oidcClientId,
      oidcClientSecret: input.protocol === "OIDC" ? oidcClientSecret : null,
      samlEntryPoint,
      samlIssuer,
      samlCertificate,
    };

    const connection = await tx.organizationSsoConnection.upsert({
      where: { organizationId },
      create: { organizationId, ...data },
      update: data,
      select: {
        id: true,
        protocol: true,
        enabled: true,
        enforceSso: true,
        jitProvisioning: true,
        oidcIssuer: true,
        oidcClientId: true,
        samlEntryPoint: true,
        samlIssuer: true,
        updatedAt: true,
      },
    });

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.sso.updated",
      metadata: {
        protocol: input.protocol,
        enabled: input.enabled,
        enforceSso: input.enforceSso,
      },
    });

    return connection;
  });
}

export async function createOrganizationSsoDomain(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  domain: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const normalizedDomain = normalizeDomain(input.domain);
  const token = randomBytes(32).toString("base64url");

  try {
    const domain = await prisma.$transaction(async (tx) => {
      await getManager(tx, environmentId, organizationId, userId, "domains.manage");
      const domain = await tx.organizationSsoDomain.create({
        data: {
          organizationId,
          environmentId,
          normalizedDomain,
          verificationTokenHash: hash(token),
        },
        select: {
          id: true,
          normalizedDomain: true,
          verifiedAt: true,
          createdAt: true,
        },
      });

      await writeOrganizationAudit(tx, {
        environmentId,
        organizationId,
        userId,
        action: "organization.domain.created",
        metadata: { domain: normalizedDomain },
      });

      return domain;
    });

    return {
      domain,
      dnsRecord: `_knock-sso.${normalizedDomain}`,
      dnsValue: `knock-sso-verification=${token}`,
    };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new OrganizationSsoError(
        "This domain is already registered for SSO in this environment.",
        "DOMAIN_CONFLICT",
      );
    }

    throw error;
  }
}

export async function verifyOrganizationSsoDomain(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  domainId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const domainId = requiredId(input.domainId, "domain ID");

  const domain = await prisma.$transaction(async (tx) => {
    await getManager(tx, environmentId, organizationId, userId, "domains.manage");
    return tx.organizationSsoDomain.findFirst({
      where: { id: domainId, organizationId, environmentId },
      select: {
        id: true,
        normalizedDomain: true,
        verificationTokenHash: true,
        verifiedAt: true,
      },
    });
  });

  if (!domain) {
    throw new OrganizationSsoError("SSO domain not found.", "NOT_FOUND");
  }

  if (domain.verifiedAt) {
    return { id: domain.id, domain: domain.normalizedDomain, verified: true };
  }

  let records: string[][];
  try {
    records = await resolveTxt(`_knock-sso.${domain.normalizedDomain}`);
  } catch {
    throw new OrganizationSsoError(
      "The SSO verification TXT record was not found.",
      "DOMAIN_UNVERIFIED",
    );
  }

  const verified = records.some((record) => {
    const value = record.join("");
    const prefix = "knock-sso-verification=";
    if (!value.startsWith(prefix)) return false;

    const token = value.slice(prefix.length);
    return (
      /^[A-Za-z0-9_-]{43}$/.test(token) &&
      hash(token) === domain.verificationTokenHash
    );
  });

  if (!verified) {
    throw new OrganizationSsoError(
      "The SSO verification TXT record does not match.",
      "DOMAIN_UNVERIFIED",
    );
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.organizationSsoDomain.updateMany({
      where: {
        id: domain.id,
        organizationId,
        environmentId,
        verificationTokenHash: domain.verificationTokenHash,
        verifiedAt: null,
      },
      data: { verifiedAt: new Date() },
    });

    if (result.count === 1) {
      await writeOrganizationAudit(tx, {
        environmentId,
        organizationId,
        userId,
        action: "organization.domain.verified",
        metadata: { domain: domain.normalizedDomain },
      });
    }

    return result;
  });

  if (updated.count !== 1) {
    const current = await prisma.organizationSsoDomain.findFirst({
      where: { id: domain.id, organizationId, environmentId },
      select: { verifiedAt: true },
    });

    if (!current?.verifiedAt) {
      throw new OrganizationSsoError(
        "The SSO domain changed while verification was in progress.",
        "DOMAIN_UNVERIFIED",
      );
    }
  }

  return { id: domain.id, domain: domain.normalizedDomain, verified: true };
}

export async function deleteOrganizationSsoDomain(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  domainId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const domainId = requiredId(input.domainId, "domain ID");

  return prisma.$transaction(async (tx) => {
    await getManager(tx, environmentId, organizationId, userId, "domains.manage");
    const deleted = await tx.organizationSsoDomain.deleteMany({
      where: { id: domainId, organizationId, environmentId },
    });

    if (deleted.count !== 1) {
      throw new OrganizationSsoError("SSO domain not found.", "NOT_FOUND");
    }

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.domain.deleted",
      metadata: { domainId },
    });

    return { id: domainId, deleted: true };
  });
}

export async function findSsoForEmail(input: {
  environmentId: string;
  email: string;
}) {
  if (typeof input.email !== "string" || input.email.length > 320) {
    return null;
  }

  const email = input.email.trim().toLowerCase();
  const separator = email.lastIndexOf("@");

  if (separator <= 0 || separator === email.length - 1) {
    return null;
  }

  const domain = normalizeDomain(email.slice(separator + 1));

  return prisma.organizationSsoDomain.findFirst({
    where: {
      environmentId: requiredId(input.environmentId, "environment ID"),
      normalizedDomain: domain,
      verifiedAt: { not: null },
      organization: {
        ssoConnection: { is: { enabled: true } },
      },
    },
    select: {
      organizationId: true,
      normalizedDomain: true,
      organization: {
        select: {
          name: true,
          ssoConnection: {
            select: {
              id: true,
              protocol: true,
              enabled: true,
              enforceSso: true,
              jitProvisioning: true,
              oidcIssuer: true,
              oidcClientId: true,
              oidcClientSecret: true,
              samlEntryPoint: true,
              samlIssuer: true,
              samlCertificate: true,
            },
          },
        },
      },
    },
  });
}

export async function getOrganizationSsoLoginConfiguration(input: {
  environmentId: string;
  organizationId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const connection = await prisma.organizationSsoConnection.findFirst({
    where: {
      organizationId,
      enabled: true,
      organization: {
        environmentId,
        ssoDomains: { some: { verifiedAt: { not: null } } },
      },
    },
    select: {
      id: true,
      protocol: true,
      enforceSso: true,
      jitProvisioning: true,
      oidcIssuer: true,
      oidcClientId: true,
      oidcClientSecret: true,
      samlEntryPoint: true,
      samlIssuer: true,
      samlCertificate: true,
      organization: {
        select: {
          name: true,
          ssoDomains: {
            where: { verifiedAt: { not: null } },
            select: { normalizedDomain: true },
          },
        },
      },
    },
  });

  if (!connection) {
    throw new OrganizationSsoError(
      "Organization SSO is not configured or enabled.",
      "NOT_FOUND",
    );
  }

  return {
    ...connection,
    oidcClientSecret: connection.oidcClientSecret
      ? decryptSsoSecret(connection.oidcClientSecret)
      : null,
  };
}

export async function getOrganizationSamlMetadata(input: {
  environmentId: string;
  organizationId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const organization = await prisma.organization.findFirst({
    where: { id: organizationId, environmentId },
    select: { id: true },
  });

  if (!organization) {
    throw new OrganizationSsoError("Organization not found.", "NOT_FOUND");
  }

  return {
    entityId: `urn:knock:sso:${organization.id}`,
    organizationId: organization.id,
  };
}

export async function assertSsoNotRequired(input: {
  environmentId: string;
  email: string;
}): Promise<void> {
  const result = await findSsoForEmail(input);
  if (result?.organization.ssoConnection?.enforceSso) {
    throw new OrganizationSsoError(
      "This organization requires sign-in through its SSO provider.",
      "SSO_REQUIRED",
    );
  }
}
