import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";
import { consumeRateLimit } from "../redis/rate-limit";

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function writeOrganizationScimAudit(
  tx: Transaction,
  input: {
    environmentId: string;
    organizationId: string;
    action: string;
    actorUserId?: string;
    metadata?: Record<string, string | number | boolean | null>;
  },
) {
  await tx.auditLog.create({
    data: {
      environmentId: input.environmentId,
      actorUserId: input.actorUserId ?? null,
      action: input.action,
      resourceType: "organization",
      resourceId: input.organizationId,
      metadata: input.metadata,
    },
  });
}

export class OrganizationScimError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "TOKEN_INVALID"
      | "TOKEN_EXPIRED"
      | "TOKEN_REVOKED"
      | "CONFLICT"
      | "RATE_LIMITED",
  ) {
    super(message);
    this.name = "OrganizationScimError";
  }
}

function requiredId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
    throw new OrganizationScimError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }

  return value.trim();
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function getManager(
  tx: Transaction,
  environmentId: string,
  organizationId: string,
  userId: string,
) {
  const membership = await tx.organizationMember.findFirst({
    where: {
      organizationId,
      userId,
      organization: { environmentId },
    },
    select: { role: true },
  });

  if (!membership) {
    throw new OrganizationScimError("Organization not found.", "NOT_FOUND");
  }

  if (membership.role !== "OWNER" && membership.role !== "ADMIN") {
    throw new OrganizationScimError(
      "Only organization owners and administrators can manage SCIM.",
      "FORBIDDEN",
    );
  }
}

export async function createOrganizationScimToken(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  name: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const name = input.name.trim();

  if (name.length < 1 || name.length > 100) {
    throw new OrganizationScimError(
      "SCIM token names must contain between 1 and 100 characters.",
      "INVALID_INPUT",
    );
  }

  const token = `scim_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

  const saved = await prisma.$transaction(async (tx) => {
    await getManager(tx, environmentId, organizationId, userId);

    const scimToken = await tx.organizationScimToken.create({
      data: {
        organizationId,
        environmentId,
        name,
        tokenHash: hashToken(token),
        prefix: token.slice(0, 12),
        createdByUserId: userId,
        expiresAt,
      },
      select: {
        id: true,
        name: true,
        prefix: true,
        createdAt: true,
        expiresAt: true,
      },
    });

    await writeOrganizationScimAudit(tx, {
      environmentId,
      organizationId,
      actorUserId: userId,
      action: "organization.scim.token.created",
      metadata: { tokenId: scimToken.id },
    });

    return scimToken;
  });

  return { token, scimToken: saved };
}

export async function listOrganizationScimTokens(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  return prisma.$transaction(async (tx) => {
    await getManager(tx, environmentId, organizationId, userId);

    return tx.organizationScimToken.findMany({
      where: { organizationId, environmentId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        prefix: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
  });
}

export async function revokeOrganizationScimToken(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  tokenId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const tokenId = requiredId(input.tokenId, "SCIM token ID");

  return prisma.$transaction(async (tx) => {
    await getManager(tx, environmentId, organizationId, userId);
    const revoked = await tx.organizationScimToken.updateMany({
      where: {
        id: tokenId,
        organizationId,
        environmentId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });

    if (revoked.count !== 1) {
      throw new OrganizationScimError("SCIM token not found.", "NOT_FOUND");
    }

    await writeOrganizationScimAudit(tx, {
      environmentId,
      organizationId,
      actorUserId: userId,
      action: "organization.scim.token.revoked",
      metadata: { tokenId },
    });

    return { id: tokenId, revoked: true };
  });
}

export async function authenticateOrganizationScimToken(input: {
  token: string;
  organizationId: string;
}) {
  const organizationId = requiredId(input.organizationId, "organization ID");

  if (
    typeof input.token !== "string" ||
    !/^scim_[A-Za-z0-9_-]{43}$/.test(input.token)
  ) {
    throw new OrganizationScimError(
      "The SCIM bearer token is invalid.",
      "TOKEN_INVALID",
    );
  }

  const tokenHash = hashToken(input.token);
  const record = await prisma.organizationScimToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      organizationId: true,
      environmentId: true,
      expiresAt: true,
      revokedAt: true,
    },
  });

  if (!record || record.organizationId !== organizationId) {
    throw new OrganizationScimError(
      "The SCIM bearer token is invalid.",
      "TOKEN_INVALID",
    );
  }

  if (record.revokedAt) {
    throw new OrganizationScimError(
      "The SCIM bearer token has been revoked.",
      "TOKEN_REVOKED",
    );
  }

  if (record.expiresAt <= new Date()) {
    throw new OrganizationScimError(
      "The SCIM bearer token has expired.",
      "TOKEN_EXPIRED",
    );
  }

  const now = new Date();
  const used = await prisma.organizationScimToken.updateMany({
    where: {
      id: record.id,
      organizationId,
      revokedAt: null,
      expiresAt: { gt: now },
    },
    data: { lastUsedAt: now },
  });

  if (used.count !== 1) {
    throw new OrganizationScimError(
      "The SCIM bearer token is invalid.",
      "TOKEN_INVALID",
    );
  }

  const rateLimit = await consumeRateLimit({
    namespace: "scim:token",
    identifier: record.id,
    limit: 600,
    windowSeconds: 60,
  });

  if (!rateLimit.allowed) {
    throw new OrganizationScimError(
      "The SCIM token has exceeded its request rate limit.",
      "RATE_LIMITED",
    );
  }

  return {
    organizationId: record.organizationId,
    environmentId: record.environmentId,
  };
}
