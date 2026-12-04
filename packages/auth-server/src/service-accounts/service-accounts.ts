import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";
import {
  validateOAuthScopeArray,
  type OAuthScope,
} from "../oauth/scopes";

export type ServiceAccountErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_CREDENTIALS";

export class ServiceAccountError extends Error {
  constructor(
    message: string,
    public readonly code: ServiceAccountErrorCode,
  ) {
    super(message);
    this.name = "ServiceAccountError";
  }
}

type EnvironmentAccess = {
  id: string;
  type: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
  application: {
    id: string;
    name: string;
    workspace: {
      members: Array<{ role: string }>;
    };
  };
};

async function getAccessibleEnvironment(
  userId: string,
  environmentId: string,
): Promise<EnvironmentAccess> {
  const environment = await prisma.environment.findFirst({
    where: {
      id: environmentId,
      application: {
        workspace: {
          members: { some: { userId } },
        },
      },
    },
    select: {
      id: true,
      type: true,
      application: {
        select: {
          id: true,
          name: true,
          workspace: {
            select: {
              members: {
                where: { userId },
                select: { role: true },
                take: 1,
              },
            },
          },
        },
      },
    },
  });

  if (!environment) {
    throw new ServiceAccountError(
      "Environment not found or access denied.",
      "NOT_FOUND",
    );
  }

  return environment as EnvironmentAccess;
}

function requireManagementRole(environment: EnvironmentAccess) {
  const role = environment.application.workspace.members[0]?.role;

  if (!role || !hasWorkspacePermission(role, "service_accounts.manage")) {
    throw new ServiceAccountError(
      "Your workspace role cannot manage service accounts.",
      "FORBIDDEN",
    );
  }
}

function normalizeId(value: string, label: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ServiceAccountError(`A valid ${label} is required.`, "INVALID_INPUT");
  }
  return value.trim();
}

function normalizeName(value: string) {
  if (typeof value !== "string") {
    throw new ServiceAccountError("Provide a valid service account name.", "INVALID_INPUT");
  }

  const name = value.trim();
  if (name.length < 2 || name.length > 80) {
    throw new ServiceAccountError(
      "Service account name must contain between 2 and 80 characters.",
      "INVALID_INPUT",
    );
  }
  return name;
}

function normalizeExpiry(value?: Date | string | null) {
  if (value === undefined || value === null) return null;

  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
    throw new ServiceAccountError(
      "Service account expiration must be a valid future date.",
      "INVALID_INPUT",
    );
  }
  return date;
}

function normalizeScopes(value?: readonly unknown[]): OAuthScope[] {
  try {
    return validateOAuthScopeArray(value ?? []);
  } catch {
    throw new ServiceAccountError(
      "One or more service-account scopes are unsupported or duplicated.",
      "INVALID_INPUT",
    );
  }
}

function hashSecret(secret: string) {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

function createCredentials() {
  const clientId = `af_svc_${randomBytes(18).toString("base64url")}`;
  const secret = `af_svc_secret_${randomBytes(32).toString("base64url")}`;

  return {
    clientId,
    secret,
    secretHash: hashSecret(secret),
    secretPrefix: secret.slice(0, 24),
  };
}

export async function createServiceAccount(input: {
  userId: string;
  environmentId: string;
  name: string;
  scopes?: readonly unknown[];
  expiresAt?: Date | string | null;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const name = normalizeName(input.name);
  const scopes = normalizeScopes(input.scopes);
  const expiresAt = normalizeExpiry(input.expiresAt);

  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const credentials = createCredentials();

  const serviceAccount = await prisma.serviceAccount.create({
    data: {
      environmentId,
      name,
      clientId: credentials.clientId,
      secretHash: credentials.secretHash,
      secretPrefix: credentials.secretPrefix,
      scopes,
      expiresAt,
    },
    select: {
      id: true,
      name: true,
      clientId: true,
      secretPrefix: true,
      scopes: true,
      createdAt: true,
      expiresAt: true,
      lastUsedAt: true,
      revokedAt: true,
    },
  });

  return {
    serviceAccount,
    clientSecret: credentials.secret,
  };
}

export async function listServiceAccounts(input: {
  userId: string;
  environmentId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");

  const environment = await getAccessibleEnvironment(userId, environmentId);

  const serviceAccounts = await prisma.serviceAccount.findMany({
    where: { environmentId },
    select: {
      id: true,
      name: true,
      clientId: true,
      secretPrefix: true,
      scopes: true,
      createdAt: true,
      expiresAt: true,
      lastUsedAt: true,
      revokedAt: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return {
    environment: {
      id: environment.id,
      type: environment.type,
      applicationId: environment.application.id,
      applicationName: environment.application.name,
    },
    serviceAccounts,
  };
}

export async function revokeServiceAccount(input: {
  userId: string;
  environmentId: string;
  serviceAccountId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const serviceAccountId = normalizeId(input.serviceAccountId, "service account ID");

  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const existing = await prisma.serviceAccount.findFirst({
    where: { id: serviceAccountId, environmentId },
    select: { id: true, revokedAt: true },
  });

  if (!existing || existing.revokedAt) {
    throw new ServiceAccountError("Service account not found.", "NOT_FOUND");
  }

  const result = await prisma.serviceAccount.updateMany({
    where: {
      id: serviceAccountId,
      environmentId,
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });

  if (result.count !== 1) {
    throw new ServiceAccountError(
      "Service account was already revoked or no longer exists.",
      "NOT_FOUND",
    );
  }

  return { success: true };
}

export async function rotateServiceAccountSecret(input: {
  userId: string;
  environmentId: string;
  serviceAccountId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const serviceAccountId = normalizeId(input.serviceAccountId, "service account ID");

  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const existing = await prisma.serviceAccount.findFirst({
    where: { id: serviceAccountId, environmentId },
    select: { id: true, revokedAt: true },
  });

  if (!existing || existing.revokedAt) {
    throw new ServiceAccountError("Service account not found.", "NOT_FOUND");
  }

  const credentials = createCredentials();
  const result = await prisma.serviceAccount.updateMany({
    where: {
      id: serviceAccountId,
      environmentId,
      revokedAt: null,
    },
    data: {
      secretHash: credentials.secretHash,
      secretPrefix: credentials.secretPrefix,
    },
  });

  if (result.count !== 1) {
    throw new ServiceAccountError(
      "Service account was revoked or no longer exists.",
      "NOT_FOUND",
    );
  }

  const serviceAccount = await prisma.serviceAccount.findFirst({
    where: { id: serviceAccountId, environmentId },
    select: {
      id: true,
      name: true,
      clientId: true,
      secretPrefix: true,
      scopes: true,
      createdAt: true,
      expiresAt: true,
      lastUsedAt: true,
      revokedAt: true,
    },
  });

  if (!serviceAccount || serviceAccount.revokedAt) {
    throw new ServiceAccountError("Service account not found.", "NOT_FOUND");
  }

  return {
    serviceAccount,
    clientSecret: credentials.secret,
  };
}

export async function authenticateServiceAccount(input: {
  clientId: string;
  clientSecret: string;
}) {
  const clientId =
    typeof input.clientId === "string" ? input.clientId.trim() : "";
  const clientSecret =
    typeof input.clientSecret === "string" ? input.clientSecret : "";

  if (
    !/^af_svc_[A-Za-z0-9_-]{20,100}$/.test(clientId) ||
    !/^af_svc_secret_[A-Za-z0-9_-]{40,100}$/.test(clientSecret)
  ) {
    throw new ServiceAccountError(
      "Invalid client credentials.",
      "INVALID_CREDENTIALS",
    );
  }

  const account = await prisma.serviceAccount.findUnique({
    where: { clientId },
    select: {
      id: true,
      environmentId: true,
      clientId: true,
      secretHash: true,
      scopes: true,
      expiresAt: true,
      revokedAt: true,
    },
  });

  const candidateHash = Buffer.from(hashSecret(clientSecret), "hex");
  const storedHash = account
    ? Buffer.from(account.secretHash, "hex")
    : Buffer.alloc(32);

  const hashMatches =
    storedHash.length === candidateHash.length &&
    timingSafeEqual(storedHash, candidateHash);

  const now = new Date();

  if (
    !account ||
    !hashMatches ||
    account.revokedAt !== null ||
    (account.expiresAt !== null && account.expiresAt <= now)
  ) {
    throw new ServiceAccountError(
      "Invalid client credentials.",
      "INVALID_CREDENTIALS",
    );
  }

  let scopes: OAuthScope[];

  try {
    scopes = validateOAuthScopeArray(account.scopes);
  } catch {
    throw new ServiceAccountError(
      "Service account has invalid configured scopes.",
      "INVALID_INPUT",
    );
  }

  // Prevent a concurrent secret rotation or revocation from authenticating.
  const updated = await prisma.serviceAccount.updateMany({
    where: {
      id: account.id,
      environmentId: account.environmentId,
      clientId: account.clientId,
      secretHash: account.secretHash,
      revokedAt: null,
      OR: [
        { expiresAt: null },
        { expiresAt: { gt: now } },
      ],
    },
    data: { lastUsedAt: now },
  });

  if (updated.count !== 1) {
    throw new ServiceAccountError(
      "Invalid client credentials.",
      "INVALID_CREDENTIALS",
    );
  }

  return {
    serviceAccountId: account.id,
    environmentId: account.environmentId,
    clientId: account.clientId,
    scopes,
    expiresAt: account.expiresAt,
  };
}