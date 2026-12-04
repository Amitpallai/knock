import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VALID_ROLES = [
  "ADMIN",
  "DEVELOPER",
  "BILLING",
  "VIEWER",
] as const;

type ManagedRole = (typeof VALID_ROLES)[number];
type WorkspaceRole = "OWNER" | ManagedRole;

export class WorkspaceMemberError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "INVITATION_EXISTS"
      | "INVITATION_INVALID"
      | "INVITATION_EXPIRED"
      | "EMAIL_MISMATCH"
      | "ALREADY_MEMBER"
      | "OWNER_PROTECTED",
  ) {
    super(message);
    this.name = "WorkspaceMemberError";
  }
}

function requiredId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
    throw new WorkspaceMemberError(`A valid ${label} is required.`, "INVALID_INPUT");
  }

  return value.trim();
}

function normalizeEmail(value: string): string {
  if (typeof value !== "string") {
    throw new WorkspaceMemberError("A valid email address is required.", "INVALID_INPUT");
  }

  const email = value.trim().toLowerCase();

  if (
    email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new WorkspaceMemberError("A valid email address is required.", "INVALID_INPUT");
  }

  return email;
}

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function requireManager(role: string) {
  if (role !== "OWNER" && role !== "ADMIN") {
    throw new WorkspaceMemberError(
      "Your workspace role cannot manage members.",
      "FORBIDDEN",
    );
  }
}

function requireRoleManagementPermission(
  actorRole: string,
  targetRole: string,
  nextRole?: string,
) {
  if (targetRole === "OWNER") {
    throw new WorkspaceMemberError(
      "Workspace ownership cannot be changed through member management.",
      "OWNER_PROTECTED",
    );
  }

  if (actorRole === "ADMIN" && targetRole === "ADMIN") {
    throw new WorkspaceMemberError(
      "Only the workspace owner can manage administrators.",
      "FORBIDDEN",
    );
  }

  if (actorRole === "ADMIN" && nextRole === "ADMIN") {
    throw new WorkspaceMemberError(
      "Only the workspace owner can promote administrators.",
      "FORBIDDEN",
    );
  }
}

async function getManagerRole(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  workspaceId: string,
  userId: string,
) {
  const membership = await tx.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId,
        userId,
      },
    },
    select: {
      role: true,
    },
  });

  if (!membership) {
    throw new WorkspaceMemberError("Workspace not found.", "NOT_FOUND");
  }

  requireManager(membership.role);
  return membership.role;
}

export async function listWorkspaceMembers(input: {
  userId: string;
  workspaceId: string;
}) {
  const userId = requiredId(input.userId, "user ID");
  const workspaceId = requiredId(input.workspaceId, "workspace ID");

  return prisma.$transaction(async (tx) => {
    await getManagerRole(tx, workspaceId, userId);

    const [members, invitations] = await Promise.all([
      tx.workspaceMember.findMany({
        where: { workspaceId },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          role: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              email: true,
              name: true,
              imageUrl: true,
            },
          },
        },
      }),
      tx.workspaceInvitation.findMany({
        where: {
          workspaceId,
          status: "PENDING",
        },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          email: true,
          role: true,
          status: true,
          expiresAt: true,
          createdAt: true,
          invitedBy: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      }),
    ]);

    return { members, invitations };
  });
}

export async function createWorkspaceInvitation(input: {
  userId: string;
  workspaceId: string;
  email: string;
  role: ManagedRole;
}) {
  const userId = requiredId(input.userId, "user ID");
  const workspaceId = requiredId(input.workspaceId, "workspace ID");
  const normalizedEmail = normalizeEmail(input.email);

  if (!VALID_ROLES.includes(input.role)) {
    throw new WorkspaceMemberError("Invalid invitation role.", "INVALID_INPUT");
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashInvitationToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);

  const invitation = await prisma.$transaction(async (tx) => {
    const actorRole = await getManagerRole(tx, workspaceId, userId);

    if (actorRole === "ADMIN" && input.role === "ADMIN") {
      throw new WorkspaceMemberError(
        "Only the workspace owner can invite administrators.",
        "FORBIDDEN",
      );
    }

    const existingUser = await tx.platformUser.findUnique({
      where: { normalizedEmail },
      select: {
        memberships: {
          where: { workspaceId },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (existingUser?.memberships.length) {
      throw new WorkspaceMemberError(
        "This user is already a workspace member.",
        "ALREADY_MEMBER",
      );
    }

    const existingInvitation = await tx.workspaceInvitation.findFirst({
      where: {
        workspaceId,
        normalizedEmail,
        status: "PENDING",
      },
      select: {
        id: true,
        expiresAt: true,
      },
    });

    if (existingInvitation && existingInvitation.expiresAt > now) {
      throw new WorkspaceMemberError(
        "A pending invitation already exists for this email.",
        "INVITATION_EXISTS",
      );
    }

    if (existingInvitation) {
      await tx.workspaceInvitation.updateMany({
        where: {
          id: existingInvitation.id,
          status: "PENDING",
        },
        data: {
          status: "CANCELED",
          canceledAt: now,
        },
      });
    }

    return tx.workspaceInvitation.create({
      data: {
        workspaceId,
        email: normalizedEmail,
        normalizedEmail,
        role: input.role,
        tokenHash,
        expiresAt,
        invitedByUserId: userId,
      },
      select: {
        id: true,
        email: true,
        role: true,
        expiresAt: true,
        createdAt: true,
      },
    });
  });

  return {
    invitation,
    token,
  };
}

export async function acceptWorkspaceInvitation(input: {
  userId: string;
  token: string;
}) {
  const userId = requiredId(input.userId, "user ID");

  if (
    typeof input.token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.token)
  ) {
    throw new WorkspaceMemberError(
      "This invitation is invalid.",
      "INVITATION_INVALID",
    );
  }

  const tokenHash = hashInvitationToken(input.token);
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const [user, invitation] = await Promise.all([
      tx.platformUser.findUnique({
        where: { id: userId },
        select: {
          id: true,
          normalizedEmail: true,
        },
      }),
      tx.workspaceInvitation.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          workspaceId: true,
          normalizedEmail: true,
          role: true,
          status: true,
          expiresAt: true,
        },
      }),
    ]);

    if (!user || !invitation || invitation.status !== "PENDING") {
      throw new WorkspaceMemberError(
        "This invitation is invalid or has already been used.",
        "INVITATION_INVALID",
      );
    }

    if (invitation.expiresAt <= now) {
      throw new WorkspaceMemberError(
        "This invitation has expired.",
        "INVITATION_EXPIRED",
      );
    }

    if (user.normalizedEmail !== invitation.normalizedEmail) {
      throw new WorkspaceMemberError(
        "Sign in with the email address that received this invitation.",
        "EMAIL_MISMATCH",
      );
    }

    const claimed = await tx.workspaceInvitation.updateMany({
      where: {
        id: invitation.id,
        status: "PENDING",
        expiresAt: { gt: now },
      },
      data: {
        status: "ACCEPTED",
        acceptedAt: now,
      },
    });

    if (claimed.count !== 1) {
      throw new WorkspaceMemberError(
        "This invitation has already been used or expired.",
        "INVITATION_INVALID",
      );
    }

    return tx.workspaceMember.create({
      data: {
        workspaceId: invitation.workspaceId,
        userId,
        role: invitation.role,
      },
      select: {
        id: true,
        workspaceId: true,
        userId: true,
        role: true,
        createdAt: true,
      },
    });
  });
}

export async function updateWorkspaceMemberRole(input: {
  userId: string;
  workspaceId: string;
  memberUserId: string;
  role: ManagedRole;
}) {
  const userId = requiredId(input.userId, "user ID");
  const workspaceId = requiredId(input.workspaceId, "workspace ID");
  const memberUserId = requiredId(input.memberUserId, "member user ID");

  if (userId === memberUserId) {
    throw new WorkspaceMemberError(
      "You cannot change your own workspace role.",
      "FORBIDDEN",
    );
  }

  if (!VALID_ROLES.includes(input.role)) {
    throw new WorkspaceMemberError("Invalid member role.", "INVALID_INPUT");
  }

  return prisma.$transaction(async (tx) => {
    const actorRole = await getManagerRole(tx, workspaceId, userId);

    const target = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId: memberUserId,
        },
      },
      select: { role: true },
    });

    if (!target) {
      throw new WorkspaceMemberError("Member not found.", "NOT_FOUND");
    }

    requireRoleManagementPermission(actorRole, target.role, input.role);

    return tx.workspaceMember.update({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId: memberUserId,
        },
      },
      data: { role: input.role },
      select: {
        id: true,
        workspaceId: true,
        userId: true,
        role: true,
        createdAt: true,
      },
    });
  });
}

export async function removeWorkspaceMember(input: {
  userId: string;
  workspaceId: string;
  memberUserId: string;
}) {
  const userId = requiredId(input.userId, "user ID");
  const workspaceId = requiredId(input.workspaceId, "workspace ID");
  const memberUserId = requiredId(input.memberUserId, "member user ID");

  if (userId === memberUserId) {
    throw new WorkspaceMemberError(
      "You cannot remove yourself through member management.",
      "FORBIDDEN",
    );
  }

  return prisma.$transaction(async (tx) => {
    const actorRole = await getManagerRole(tx, workspaceId, userId);

    const target = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId: memberUserId,
        },
      },
      select: { role: true },
    });

    if (!target) {
      throw new WorkspaceMemberError("Member not found.", "NOT_FOUND");
    }

    requireRoleManagementPermission(actorRole, target.role);

    return tx.workspaceMember.delete({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId: memberUserId,
        },
      },
      select: {
        id: true,
        userId: true,
        role: true,
      },
    });
  });
}

export async function cancelWorkspaceInvitation(input: {
  userId: string;
  workspaceId: string;
  invitationId: string;
}) {
  const userId = requiredId(input.userId, "user ID");
  const workspaceId = requiredId(input.workspaceId, "workspace ID");
  const invitationId = requiredId(input.invitationId, "invitation ID");

  return prisma.$transaction(async (tx) => {
    const actorRole = await getManagerRole(tx, workspaceId, userId);

    const invitation = await tx.workspaceInvitation.findFirst({
      where: {
        id: invitationId,
        workspaceId,
        status: "PENDING",
      },
      select: {
        id: true,
        role: true,
      },
    });

    if (!invitation) {
      throw new WorkspaceMemberError(
        "Pending invitation not found.",
        "NOT_FOUND",
      );
    }

    if (actorRole === "ADMIN" && invitation.role === "ADMIN") {
      throw new WorkspaceMemberError(
        "Only the workspace owner can cancel administrator invitations.",
        "FORBIDDEN",
      );
    }

    const result = await tx.workspaceInvitation.updateMany({
      where: {
        id: invitation.id,
        status: "PENDING",
      },
      data: {
        status: "CANCELED",
        canceledAt: new Date(),
      },
    });

    if (result.count !== 1) {
      throw new WorkspaceMemberError(
        "This invitation is no longer pending.",
        "INVITATION_INVALID",
      );
    }

    return { id: invitation.id, canceled: true };
  });
}
