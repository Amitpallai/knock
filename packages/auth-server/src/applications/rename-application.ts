
import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";


export class RenameApplicationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN",
  ) {
    super(message);
    this.name = "RenameApplicationError";
  }
}

export async function renameApplication(input: {
  userId: string;
  applicationId: string;
  name: string;
}) {
  const userId = input.userId?.trim();
  const applicationId = input.applicationId?.trim();
  const name = input.name?.trim();

  if (
    !userId ||
    !applicationId ||
    !name ||
    name.length < 2 ||
    name.length > 80
  ) {
    throw new RenameApplicationError(
      "Provide a valid application ID and a name between 2 and 80 characters.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    const application = await tx.application.findFirst({
      where: {
        id: applicationId,
        workspace: {
          members: {
            some: {
              userId,
            },
          },
        },
      },
      select: {
        id: true,
        workspaceId: true,
      },
    });

    if (!application) {
      throw new RenameApplicationError(
        "Application not found.",
        "NOT_FOUND",
      );
    }

    const membership = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: application.workspaceId,
          userId,
        },
      },
      select: {
        role: true,
      },
    });

    if (!membership) {
      throw new RenameApplicationError(
        "Application not found.",
        "NOT_FOUND",
      );
    }

    if (!hasWorkspacePermission(membership.role, "applications.update")) {
      throw new RenameApplicationError(
        "Your workspace role cannot rename applications.",
        "FORBIDDEN",
      );
    }

    return tx.application.update({
      where: {
        id: application.id,
      },
      data: {
        name,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        workspaceId: true,
        updatedAt: true,
      },
    });
  });
}
