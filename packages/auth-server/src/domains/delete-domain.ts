
import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";


export class DeleteDomainError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN",
  ) {
    super(message);
    this.name = "DeleteDomainError";
  }
}

export async function deleteDomain(input: {
  userId: string;
  domainId: string;
}) {
  const userId = input.userId?.trim();
  const domainId = input.domainId?.trim();

  if (!userId || !domainId) {
    throw new DeleteDomainError(
      "A valid user and domain are required.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    const domain = await tx.domain.findFirst({
      where: {
        id: domainId,
        environment: {
          application: {
            workspace: {
              members: {
                some: { userId },
              },
            },
          },
        },
      },
      select: {
        id: true,
        environment: {
          select: {
            application: {
              select: {
                workspaceId: true,
              },
            },
          },
        },
      },
    });

    if (!domain) {
      throw new DeleteDomainError(
        "Domain not found.",
        "NOT_FOUND",
      );
    }

    const membership = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: domain.environment.application.workspaceId,
          userId,
        },
      },
      select: {
        role: true,
      },
    });

    if (!membership) {
      throw new DeleteDomainError(
        "Domain not found.",
        "NOT_FOUND",
      );
    }

    if (!hasWorkspacePermission(membership.role, "domains.manage")) {
      throw new DeleteDomainError(
        "Your workspace role cannot manage domains.",
        "FORBIDDEN",
      );
    }

    await tx.domain.delete({
      where: {
        id: domain.id,
      },
    });

    return {
      id: domain.id,
      deleted: true,
    };
  });
}
