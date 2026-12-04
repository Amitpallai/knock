import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";
import {
  encryptWebhookSecret,
  generateWebhookSecret,
  hashWebhookSecret,
  validateWebhookUrl,
  WebhookSecurityError,
} from "./security";

export type WebhookEndpointErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONFIGURATION";

export class WebhookEndpointError extends Error {
  constructor(
    message: string,
    public readonly code: WebhookEndpointErrorCode,
  ) {
    super(message);
    this.name = "WebhookEndpointError";
  }
}

type EnvironmentAccess = {
  id: string;
  application: {
    id: string;
    name: string;
    workspace: {
      members: Array<{ role: string }>;
    };
  };
};

const endpointMetadataSelect = {
  id: true,
  environmentId: true,
  url: true,
  secretVersion: true,
  enabled: true,
  lastTriggeredAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

function normalizeId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 200) {
    throw new WebhookEndpointError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }

  return value.trim();
}

function normalizeNameNotUsed() {
  // Kept intentionally empty: webhook endpoints are identified by URL.
}

function normalizeUrl(value: string): string {
  try {
    return validateWebhookUrl(value, {
      allowLocalhost: process.env.NODE_ENV !== "production",
    });
  } catch (error) {
    if (error instanceof WebhookSecurityError) {
      throw new WebhookEndpointError(error.message, error.code === "CONFIGURATION"
        ? "CONFIGURATION"
        : "INVALID_INPUT");
    }
    throw error;
  }
}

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
    throw new WebhookEndpointError(
      "Environment not found or access denied.",
      "NOT_FOUND",
    );
  }

  return environment as EnvironmentAccess;
}

function requireManagementRole(environment: EnvironmentAccess): void {
  const role = environment.application.workspace.members[0]?.role;

  if (!role || !hasWorkspacePermission(role, "webhooks.manage")) {
    throw new WebhookEndpointError(
      "Your workspace role cannot manage webhook endpoints.",
      "FORBIDDEN",
    );
  }
}

function mapEndpointError(error: unknown): never {
  if (error instanceof WebhookEndpointError) throw error;

  if (error instanceof WebhookSecurityError) {
    throw new WebhookEndpointError(
      error.message,
      error.code === "CONFIGURATION" ? "CONFIGURATION" : "INVALID_INPUT",
    );
  }

  throw error;
}

export async function listWebhookEndpoints(input: {
  userId: string;
  environmentId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const environment = await getAccessibleEnvironment(userId, environmentId);

  const endpoints = await prisma.webhookEndpoint.findMany({
    where: { environmentId },
    select: endpointMetadataSelect,
    orderBy: { createdAt: "desc" },
  });

  return {
    environment: {
      id: environment.id,
      applicationId: environment.application.id,
      applicationName: environment.application.name,
    },
    endpoints,
  };
}

export async function createWebhookEndpoint(input: {
  userId: string;
  environmentId: string;
  url: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const url = normalizeUrl(input.url);

  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const secret = generateWebhookSecret();

  try {
    const endpoint = await prisma.webhookEndpoint.create({
      data: {
        environmentId,
        url,
        secretHash: hashWebhookSecret(secret),
        secretEncrypted: encryptWebhookSecret(secret),
        secretVersion: 1,
        enabled: true,
      },
      select: endpointMetadataSelect,
    });

    return { endpoint, secret };
  } catch (error) {
    mapEndpointError(error);
  }
}

export async function updateWebhookEndpoint(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
  url?: string;
  enabled?: boolean;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const endpointId = normalizeId(input.endpointId, "endpoint ID");

  if (input.url === undefined && input.enabled === undefined) {
    throw new WebhookEndpointError(
      "Provide a URL or enabled value to update.",
      "INVALID_INPUT",
    );
  }

  if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
    throw new WebhookEndpointError(
      "Enabled must be a boolean.",
      "INVALID_INPUT",
    );
  }

  const url = input.url === undefined ? undefined : normalizeUrl(input.url);
  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const result = await prisma.webhookEndpoint.updateMany({
    where: { id: endpointId, environmentId },
    data: {
      ...(url === undefined ? {} : { url }),
      ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
    },
  });

  if (result.count !== 1) {
    throw new WebhookEndpointError("Webhook endpoint not found.", "NOT_FOUND");
  }

  const endpoint = await prisma.webhookEndpoint.findFirst({
    where: { id: endpointId, environmentId },
    select: endpointMetadataSelect,
  });

  if (!endpoint) {
    throw new WebhookEndpointError("Webhook endpoint not found.", "NOT_FOUND");
  }

  return { endpoint };
}

export async function rotateWebhookSecret(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const endpointId = normalizeId(input.endpointId, "endpoint ID");

  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const secret = generateWebhookSecret();
  const secretEncrypted = encryptWebhookSecret(secret);
  const secretHash = hashWebhookSecret(secret);

  const result = await prisma.webhookEndpoint.updateMany({
    where: { id: endpointId, environmentId },
    data: {
      secretEncrypted,
      secretHash,
      secretVersion: { increment: 1 },
    },
  });

  if (result.count !== 1) {
    throw new WebhookEndpointError("Webhook endpoint not found.", "NOT_FOUND");
  }

  const endpoint = await prisma.webhookEndpoint.findFirst({
    where: { id: endpointId, environmentId },
    select: endpointMetadataSelect,
  });

  if (!endpoint) {
    throw new WebhookEndpointError("Webhook endpoint not found.", "NOT_FOUND");
  }

  return { endpoint, secret };
}

export async function deleteWebhookEndpoint(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const endpointId = normalizeId(input.endpointId, "endpoint ID");

  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const result = await prisma.webhookEndpoint.deleteMany({
    where: { id: endpointId, environmentId },
  });

  if (result.count !== 1) {
    throw new WebhookEndpointError("Webhook endpoint not found.", "NOT_FOUND");
  }

  return { success: true };
}