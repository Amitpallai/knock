
import { isPublicDnsHostname } from "./hostname";
import { domainToASCII } from "node:url";
import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";


export class CreateDomainError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "ALREADY_EXISTS",
  ) {
    super(message);
    this.name = "CreateDomainError";
  }
}

function normalizeHostname(value: string): string {
  const input = value.trim();

  if (
    !input ||
    input.includes("://") ||
    /[/\\:@?#\s]/.test(input) ||
    input.includes("*")
  ) {
    throw new CreateDomainError(
      "Enter a hostname only, without a URL, path, port, or wildcard.",
      "INVALID_INPUT",
    );
  }

  const hostname = domainToASCII(input.replace(/\.$/, "")).toLowerCase();

  if (
    !hostname ||
    hostname.length > 253 ||
    !isPublicDnsHostname(hostname) ||
    !hostname.includes(".")
  ) {
    throw new CreateDomainError(
      "Enter a valid public domain hostname.",
      "INVALID_INPUT",
    );
  }

  const labels = hostname.split(".");

  const valid = labels.every(
    (label) =>
      label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
  );

  if (!valid) {
    throw new CreateDomainError(
      "The domain hostname is invalid.",
      "INVALID_INPUT",
    );
  }

  return hostname;
}

export async function createDomain(input: {
  userId: string;
  environmentId: string;
  hostname: string;
}) {
  const userId = input.userId?.trim();
  const environmentId = input.environmentId?.trim();

  if (!userId || !environmentId || !input.hostname) {
    throw new CreateDomainError(
      "A valid user, environment, and hostname are required.",
      "INVALID_INPUT",
    );
  }

  const hostname = normalizeHostname(input.hostname);

  return prisma.$transaction(async (tx) => {
    const environment = await tx.environment.findFirst({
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
        application: {
          select: {
            workspaceId: true,
          },
        },
      },
    });

    if (!environment) {
      throw new CreateDomainError(
        "Environment not found.",
        "NOT_FOUND",
      );
    }

    const membership = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: environment.application.workspaceId,
          userId,
        },
      },
      select: {
        role: true,
      },
    });

    if (!membership) {
      throw new CreateDomainError(
        "Environment not found.",
        "NOT_FOUND",
      );
    }

    if (!hasWorkspacePermission(membership.role, "domains.manage")) {
      throw new CreateDomainError(
        "Your workspace role cannot manage domains.",
        "FORBIDDEN",
      );
    }

    const existing = await tx.domain.findUnique({
      where: {
        environmentId_hostname: {
          environmentId,
          hostname,
        },
      },
      select: {
        id: true,
      },
    });

    if (existing) {
      throw new CreateDomainError(
        "This domain already exists in the selected environment.",
        "ALREADY_EXISTS",
      );
    }

    return tx.domain.create({
      data: {
        environmentId,
        hostname,
        isVerified: false,
        verifiedAt: null,
      },
      select: {
        id: true,
        environmentId: true,
        hostname: true,
        isVerified: true,
        verifiedAt: true,
        createdAt: true,
      },
    });
  });
}
