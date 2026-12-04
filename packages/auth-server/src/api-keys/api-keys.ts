import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";


export type ApiKeyErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "FORBIDDEN";

export class ApiKeyError extends Error {
  constructor(
    message: string,
    public readonly code: ApiKeyErrorCode,
  ) {
    super(message);
    this.name = "ApiKeyError";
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
          members: {
            some: { userId },
          },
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
    throw new ApiKeyError(
      "Environment not found or access denied.",
      "NOT_FOUND",
    );
  }

  return environment as EnvironmentAccess;
}

function requireManagementRole(environment: EnvironmentAccess) {
  const role = environment.application.workspace.members[0]?.role;

  if (!role || !hasWorkspacePermission(role, "api_keys.manage")) {
    throw new ApiKeyError(
      "Your workspace role cannot manage API keys.",
      "FORBIDDEN",
    );
  }
}

function normalizeUserId(value: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ApiKeyError("A valid user ID is required.", "INVALID_INPUT");
  }

  return value.trim();
}

function normalizeEnvironmentId(value: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ApiKeyError(
      "A valid environment ID is required.",
      "INVALID_INPUT",
    );
  }

  return value.trim();
}

function normalizeName(value: string) {
  if (typeof value !== "string") {
    throw new ApiKeyError("Provide a valid API key name.", "INVALID_INPUT");
  }

  const name = value.trim();

  if (name.length < 2 || name.length > 80) {
    throw new ApiKeyError(
      "API key name must contain between 2 and 80 characters.",
      "INVALID_INPUT",
    );
  }

  return name;
}

function normalizeExpiry(value?: Date | string | null) {
  if (value === undefined || value === null) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);

  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
    throw new ApiKeyError(
      "API key expiration must be a valid future date.",
      "INVALID_INPUT",
    );
  }

  return date;
}

function getKeyEnvironmentPrefix(
  type: EnvironmentAccess["type"],
) {
  switch (type) {
    case "DEVELOPMENT":
      return "dev";
    case "STAGING":
      return "stg";
    case "PRODUCTION":
      return "prod";
  }
}

function hashApiKey(key: string) {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export async function createApiKey(input: {
  userId: string;
  environmentId: string;
  name: string;
  expiresAt?: Date | string | null;
}) {
  const userId = normalizeUserId(input.userId);
  const environmentId = normalizeEnvironmentId(input.environmentId);
  const name = normalizeName(input.name);
  const expiresAt = normalizeExpiry(input.expiresAt);

  const environment = await getAccessibleEnvironment(
    userId,
    environmentId,
  );

  requireManagementRole(environment);

  const rawKey = `af_${getKeyEnvironmentPrefix(environment.type)}_${randomBytes(32).toString("base64url")}`;
  const prefix = rawKey.slice(0, 16);
  const keyHash = hashApiKey(rawKey);

  const apiKey = await prisma.apiKey.create({
    data: {
      environmentId,
      name,
      prefix,
      keyHash,
      expiresAt,
    },
    select: {
      id: true,
      name: true,
      prefix: true,
      createdAt: true,
      expiresAt: true,
      lastUsedAt: true,
      revokedAt: true,
    },
  });

  // The raw key is returned once. It is never stored in the database.
  return {
    apiKey,
    secret: rawKey,
  };
}

export async function listApiKeys(input: {
  userId: string;
  environmentId: string;
}) {
  const userId = normalizeUserId(input.userId);
  const environmentId = normalizeEnvironmentId(input.environmentId);

  const environment = await getAccessibleEnvironment(
    userId,
    environmentId,
  );

  const apiKeys = await prisma.apiKey.findMany({
    where: { environmentId },
    select: {
      id: true,
      name: true,
      prefix: true,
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
    apiKeys,
  };
}

export async function revokeApiKey(input: {
  userId: string;
  environmentId: string;
  apiKeyId: string;
}) {
  const userId = normalizeUserId(input.userId);
  const environmentId = normalizeEnvironmentId(input.environmentId);

  if (typeof input.apiKeyId !== "string" || !input.apiKeyId.trim()) {
    throw new ApiKeyError("A valid API key ID is required.", "INVALID_INPUT");
  }

  const apiKeyId = input.apiKeyId.trim();

  const environment = await getAccessibleEnvironment(
    userId,
    environmentId,
  );

  requireManagementRole(environment);

  const existing = await prisma.apiKey.findFirst({
    where: {
      id: apiKeyId,
      environmentId,
    },
    select: {
      id: true,
      revokedAt: true,
    },
  });

  if (!existing || existing.revokedAt) {
    throw new ApiKeyError("API key not found.", "NOT_FOUND");
  }

  const result = await prisma.apiKey.updateMany({
    where: {
      id: apiKeyId,
      environmentId,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });

  if (result.count !== 1) {
    throw new ApiKeyError(
      "API key was already revoked or no longer exists.",
      "NOT_FOUND",
    );
  }

  return { success: true };
}