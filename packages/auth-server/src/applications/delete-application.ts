import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";

export class DeleteApplicationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "CONFIRMATION_MISMATCH",
  ) {
    super(message);
    this.name = "DeleteApplicationError";
  }
}

export async function deleteApplication(input: {
  userId: string;
  applicationId: string;
  confirmationName: string;
}) {
  const userId = input.userId?.trim();
  const applicationId = input.applicationId?.trim();
  const confirmationName = input.confirmationName?.trim();

  if (
    !userId ||
    !applicationId ||
    !confirmationName ||
    confirmationName.length < 2 ||
    confirmationName.length > 80
  ) {
    throw new DeleteApplicationError(
      "Provide a valid user, application, and confirmation name.",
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
        name: true,
        workspaceId: true,
      },
    });

    if (!application) {
      throw new DeleteApplicationError(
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
      throw new DeleteApplicationError(
        "Application not found.",
        "NOT_FOUND",
      );
    }

    if (!hasWorkspacePermission(membership.role, "applications.delete")) {
      throw new DeleteApplicationError(
        "Only the workspace owner can delete applications.",
        "FORBIDDEN",
      );
    }

    if (confirmationName !== application.name) {
      throw new DeleteApplicationError(
        "The confirmation name does not match the application name.",
        "CONFIRMATION_MISMATCH",
      );
    }

    await tx.application.delete({
      where: {
        id: application.id,
      },
    });

    return {
      id: application.id,
      name: application.name,
      deleted: true,
    };
  });
}