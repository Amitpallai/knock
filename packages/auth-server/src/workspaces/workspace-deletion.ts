import { prisma, type Prisma } from "database";

const RETENTION_DAYS = 30;

export class WorkspaceDeletionError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "ALREADY_SCHEDULED"
      | "NOT_SCHEDULED",
  ) {
    super(message);
    this.name = "WorkspaceDeletionError";
  }
}

async function requireWorkspaceOwner(
  tx: Prisma.TransactionClient,
  userId: string,
  workspaceId: string,
) {
  const membership = await tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: {
      role: true,
      workspace: {
        select: { id: true, slug: true, deletionScheduledAt: true },
      },
    },
  });
  if (!membership) {
    throw new WorkspaceDeletionError("Workspace not found.", "NOT_FOUND");
  }
  if (membership.role !== "OWNER") {
    throw new WorkspaceDeletionError(
      "Only the workspace owner can manage workspace deletion.",
      "FORBIDDEN",
    );
  }
  return membership.workspace;
}

export async function scheduleWorkspaceDeletion(input: {
  userId: string;
  workspaceId: string;
  confirmationSlug: string;
}) {
  const userId = input.userId?.trim();
  const workspaceId = input.workspaceId?.trim();
  const confirmationSlug = input.confirmationSlug?.trim();
  if (!userId || !workspaceId || !confirmationSlug) {
    throw new WorkspaceDeletionError(
      "Provide a workspace ID and type its exact slug to confirm.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    const workspace = await requireWorkspaceOwner(tx, userId, workspaceId);
    if (workspace.slug !== confirmationSlug) {
      throw new WorkspaceDeletionError(
        "The confirmation slug does not match this workspace.",
        "INVALID_INPUT",
      );
    }
    if (workspace.deletionScheduledAt) {
      throw new WorkspaceDeletionError(
        "Workspace deletion is already scheduled.",
        "ALREADY_SCHEDULED",
      );
    }

    const deletionScheduledAt = new Date(
      Date.now() + RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    return tx.workspace.update({
      where: { id: workspace.id },
      data: { deletionScheduledAt, deletionScheduledById: userId },
      select: { id: true, slug: true, deletionScheduledAt: true },
    });
  });
}

export async function cancelWorkspaceDeletion(input: {
  userId: string;
  workspaceId: string;
}) {
  const userId = input.userId?.trim();
  const workspaceId = input.workspaceId?.trim();
  if (!userId || !workspaceId) {
    throw new WorkspaceDeletionError(
      "Provide a valid user ID and workspace ID.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    const workspace = await requireWorkspaceOwner(tx, userId, workspaceId);
    if (!workspace.deletionScheduledAt) {
      throw new WorkspaceDeletionError(
        "Workspace deletion is not scheduled.",
        "NOT_SCHEDULED",
      );
    }

    return tx.workspace.update({
      where: { id: workspace.id },
      data: { deletionScheduledAt: null, deletionScheduledById: null },
      select: { id: true, slug: true, deletionScheduledAt: true },
    });
  });
}

export async function deleteExpiredScheduledWorkspaces(now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("A valid cleanup timestamp is required.");
  }
  const result = await prisma.workspace.deleteMany({
    where: { deletionScheduledAt: { lte: now } },
  });
  return { deletedCount: result.count };
}
