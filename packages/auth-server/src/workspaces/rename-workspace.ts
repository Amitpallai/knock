import { prisma } from "database";

export class RenameWorkspaceError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN",
  ) {
    super(message);
    this.name = "RenameWorkspaceError";
  }
}

export async function renameWorkspace(input: {
  userId: string;
  workspaceId: string;
  name: string;
}) {
  const userId = input.userId?.trim();
  const workspaceId = input.workspaceId?.trim();
  const name = input.name?.trim();

  if (
    !userId ||
    !workspaceId ||
    !name ||
    name.length < 2 ||
    name.length > 80
  ) {
    throw new RenameWorkspaceError(
      "Provide a valid workspace ID and a name between 2 and 80 characters.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.findFirst({
      where: {
        id: workspaceId,
        members: {
          some: { userId },
        },
      },
      select: { id: true },
    });

    if (!workspace) {
      throw new RenameWorkspaceError("Workspace not found.", "NOT_FOUND");
    }

    const membership = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: workspace.id,
          userId,
        },
      },
      select: { role: true },
    });

    if (!membership) {
      throw new RenameWorkspaceError("Workspace not found.", "NOT_FOUND");
    }

    if (membership.role !== "OWNER") {
      throw new RenameWorkspaceError(
        "Only the workspace owner can rename this workspace.",
        "FORBIDDEN",
      );
    }

    return tx.workspace.update({
      where: { id: workspace.id },
      data: { name },
      select: {
        id: true,
        name: true,
        slug: true,
        updatedAt: true,
      },
    });
  });
}
