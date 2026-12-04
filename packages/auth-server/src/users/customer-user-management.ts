import { generateSessionToken } from "@knock/auth-core";
import { prisma, type Prisma } from "database";

import { issueAccessToken } from "../jwt/access-tokens";
import {
  hasWorkspacePermission,
  type WorkspacePermission,
} from "../workspaces/permissions";
import {
  createEmailVerification,
  requestPasswordReset,
} from "./account-security";
import { isValidUsername, normalizeUsername } from "./username";
import type { UserDirectoryStatus } from "./user-directory";

const DELETED_USER_RETENTION_DAYS = 30;
const DELETED_USER_RETENTION_MS =
  DELETED_USER_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const MAX_BULK_USER_IDS = 100;
const MAX_USER_EXPORT_ROWS = 10_000;
const IMPERSONATION_TTL_SECONDS = 15 * 60;
const IMPERSONATION_ACCESS_TOKEN_TTL_SECONDS = 60;

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export class CustomerUserManagementError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "CONFLICT"
      | "RETENTION_EXPIRED"
      | "EXPORT_LIMIT",
  ) {
    super(message);
    this.name = "CustomerUserManagementError";
  }
}

type PermissionDatabase = Pick<Prisma.TransactionClient, "environment">;
type AuditDatabase = Pick<Prisma.TransactionClient, "auditLog">;

async function requireCustomerUserPermission(
  db: PermissionDatabase,
  input: {
    actorPlatformUserId: string;
    environmentId: string;
    permission: WorkspacePermission;
  },
): Promise<void> {
  const environment = await db.environment.findFirst({
    where: {
      id: input.environmentId,
      application: {
        workspace: {
          members: { some: { userId: input.actorPlatformUserId } },
        },
      },
    },
    select: {
      application: {
        select: {
          workspace: {
            select: {
              members: {
                where: { userId: input.actorPlatformUserId },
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
    throw new CustomerUserManagementError("Environment not found.", "NOT_FOUND");
  }

  const role =
    environment.application.workspace.members[0]?.role;

  if (!role || !hasWorkspacePermission(role, input.permission)) {
    throw new CustomerUserManagementError(
      "You do not have permission to manage this customer account.",
      "FORBIDDEN",
    );
  }
}

async function writeCustomerUserAudit(
  db: AuditDatabase,
  input: {
    environmentId: string;
    actorPlatformUserId?: string | null;
    targetUserId: string;
    action: string;
    metadata?: Prisma.InputJsonObject;
    userAgent?: string | null;
  },
): Promise<void> {
  await db.auditLog.create({
    data: {
      environmentId: input.environmentId,
      actorPlatformUserId: input.actorPlatformUserId ?? null,
      action: input.action,
      resourceType: "customer_user",
      resourceId: input.targetUserId,
      metadata: input.metadata,
      userAgent: input.userAgent?.slice(0, 512) ?? null,
    },
  });
}

function retentionCutoff(now: Date): Date {
  return new Date(now.getTime() - DELETED_USER_RETENTION_MS);
}

export interface AdminCustomerUserProfileInput {
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  imageUrl?: string | null;
}

export async function updateCustomerUserProfile(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  profile: AdminCustomerUserProfileInput;
  userAgent?: string | null;
}) {
  const { actorPlatformUserId, environmentId, targetUserId } = input;

  if (
    !actorPlatformUserId?.trim() ||
    !environmentId?.trim() ||
    !targetUserId?.trim() ||
    !input.profile ||
    Object.keys(input.profile).length === 0
  ) {
    throw new CustomerUserManagementError(
      "Invalid customer profile update.",
      "INVALID_INPUT",
    );
  }

  const data: AdminCustomerUserProfileInput = {};

  for (const field of ["firstName", "lastName"] as const) {
    const value = input.profile[field];
    if (value !== undefined) {
      if (value !== null && (typeof value !== "string" || value.length > 100)) {
        throw new CustomerUserManagementError(
          "Names must be no more than 100 characters.",
          "INVALID_INPUT",
        );
      }
      data[field] = value?.trim() || null;
    }
  }

  if (input.profile.username !== undefined) {
    const username = input.profile.username?.trim()
      ? normalizeUsername(input.profile.username)
      : null;

    if (username && !isValidUsername(username)) {
      throw new CustomerUserManagementError(
        "Username must be 3-30 characters and contain only letters, numbers, underscores, or hyphens.",
        "INVALID_INPUT",
      );
    }

    data.username = username;
  }

  if (input.profile.imageUrl !== undefined) {
    const imageUrl = input.profile.imageUrl?.trim() || null;

    if (imageUrl) {
      let parsed: URL;
      try {
        parsed = new URL(imageUrl);
      } catch {
        throw new CustomerUserManagementError(
          "Profile image URL must be a valid HTTPS URL.",
          "INVALID_INPUT",
        );
      }

      if (
        parsed.protocol !== "https:" ||
        parsed.username ||
        parsed.password ||
        imageUrl.length > 2048
      ) {
        throw new CustomerUserManagementError(
          "Profile image URL must be a valid HTTPS URL.",
          "INVALID_INPUT",
        );
      }
    }

    data.imageUrl = imageUrl;
  }

  try {
    return await prisma.$transaction(async (tx) => {
      await requireCustomerUserPermission(tx, {
        actorPlatformUserId,
        environmentId,
        permission: "users.manage",
      });

      const target = await tx.authUser.findFirst({
        where: {
          id: targetUserId,
          environmentId,
          deletedAt: null,
        },
        select: { id: true, disabledAt: true },
      });

      if (!target) {
        throw new CustomerUserManagementError(
          "Customer account not found.",
          "NOT_FOUND",
        );
      }

      const updated = await tx.authUser.updateMany({
        where: { id: targetUserId, environmentId, deletedAt: null },
        data,
      });

      if (updated.count !== 1) {
        throw new CustomerUserManagementError(
          "Customer account not found.",
          "NOT_FOUND",
        );
      }

      await writeCustomerUserAudit(tx, {
        environmentId,
        actorPlatformUserId,
        targetUserId,
        action: "customer_user.profile_updated",
        metadata: { changedFields: Object.keys(data) },
        userAgent: input.userAgent,
      });

      return tx.authUser.findFirst({
        where: { id: targetUserId, environmentId },
        select: {
          id: true,
          email: true,
          username: true,
          firstName: true,
          lastName: true,
          imageUrl: true,
          emailVerifiedAt: true,
          disabledAt: true,
          deletedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new CustomerUserManagementError(
        "That username is already in use.",
        "CONFLICT",
      );
    }

    throw error;
  }
}

export async function requestCustomerUserPasswordReset(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  ipAddress?: string;
  userAgent?: string | null;
}) {
  await requireCustomerUserPermission(prisma, {
    actorPlatformUserId: input.actorPlatformUserId,
    environmentId: input.environmentId,
    permission: "users.manage",
  });

  const target = await prisma.authUser.findFirst({
    where: {
      id: input.targetUserId,
      environmentId: input.environmentId,
      deletedAt: null,
      disabledAt: null,
    },
    select: { id: true, email: true },
  });

  if (!target?.email) {
    throw new CustomerUserManagementError(
      "Customer account is unavailable for password reset.",
      "NOT_FOUND",
    );
  }

  const result = await requestPasswordReset({
    environmentId: input.environmentId,
    email: target.email,
    ipAddress: input.ipAddress,
  });

  if (!result) {
    return null;
  }

  await writeCustomerUserAudit(prisma, {
    environmentId: input.environmentId,
    actorPlatformUserId: input.actorPlatformUserId,
    targetUserId: target.id,
    action: "customer_user.password_reset_requested",
    userAgent: input.userAgent,
  });

  return result;
}

export async function requestCustomerUserEmailVerification(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  ipAddress?: string;
  userAgent?: string | null;
}) {
  await requireCustomerUserPermission(prisma, {
    actorPlatformUserId: input.actorPlatformUserId,
    environmentId: input.environmentId,
    permission: "users.manage",
  });

  const result = await createEmailVerification({
    environmentId: input.environmentId,
    userId: input.targetUserId,
    ipAddress: input.ipAddress,
  });

  if (!result) {
    return null;
  }

  await writeCustomerUserAudit(prisma, {
    environmentId: input.environmentId,
    actorPlatformUserId: input.actorPlatformUserId,
    targetUserId: input.targetUserId,
    action: "customer_user.email_verification_requested",
    userAgent: input.userAgent,
  });

  return result;
}

export async function setCustomerUserEmailVerified(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  verified: boolean;
  userAgent?: string | null;
}) {
  if (typeof input.verified !== "boolean") {
    throw new CustomerUserManagementError(
      "Email verification state must be a boolean.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    await requireCustomerUserPermission(tx, {
      actorPlatformUserId: input.actorPlatformUserId,
      environmentId: input.environmentId,
      permission: "users.manage",
    });

    const target = await tx.authUser.findFirst({
      where: {
        id: input.targetUserId,
        environmentId: input.environmentId,
        deletedAt: null,
      },
      select: { id: true, email: true, emailVerifiedAt: true },
    });

    if (!target) {
      throw new CustomerUserManagementError(
        "Customer account not found.",
        "NOT_FOUND",
      );
    }

    if (input.verified && !target.email) {
      throw new CustomerUserManagementError(
        "An account needs an email address before it can be marked verified.",
        "CONFLICT",
      );
    }

    const emailVerifiedAt = input.verified
      ? target.emailVerifiedAt ?? new Date()
      : null;

    if (target.emailVerifiedAt?.getTime() !== emailVerifiedAt?.getTime()) {
      const updated = await tx.authUser.updateMany({
        where: {
          id: target.id,
          environmentId: input.environmentId,
          deletedAt: null,
        },
        data: { emailVerifiedAt },
      });

      if (updated.count !== 1) {
        throw new CustomerUserManagementError(
          "Customer account changed before the verification update completed.",
          "CONFLICT",
        );
      }

      await tx.verificationToken.updateMany({
        where: {
          environmentId: input.environmentId,
          userId: target.id,
          purpose: "EMAIL_VERIFICATION",
          consumedAt: null,
        },
        data: { consumedAt: new Date() },
      });

      await writeCustomerUserAudit(tx, {
        environmentId: input.environmentId,
        actorPlatformUserId: input.actorPlatformUserId,
        targetUserId: target.id,
        action: input.verified
          ? "customer_user.email_verified_by_admin"
          : "customer_user.email_verification_revoked",
        userAgent: input.userAgent,
      });
    }

    return { id: target.id, emailVerifiedAt };
  });
}

export async function getCustomerUserActivity(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
}) {
  await requireCustomerUserPermission(prisma, {
    actorPlatformUserId: input.actorPlatformUserId,
    environmentId: input.environmentId,
    permission: "users.read",
  });

  const target = await prisma.authUser.findFirst({
    where: { id: input.targetUserId, environmentId: input.environmentId },
    select: { id: true },
  });

  if (!target) {
    throw new CustomerUserManagementError(
      "Customer account not found.",
      "NOT_FOUND",
    );
  }

  const [sessions, events] = await Promise.all([
    prisma.authSession.findMany({
      where: {
        environmentId: input.environmentId,
        userId: input.targetUserId,
      },
      select: {
        id: true,
        createdAt: true,
        lastActiveAt: true,
        expiresAt: true,
        revokedAt: true,
        ipAddress: true,
        userAgent: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.auditLog.findMany({
      where: {
        environmentId: input.environmentId,
        resourceType: "customer_user",
        resourceId: input.targetUserId,
      },
      select: {
        id: true,
        action: true,
        actorUserId: true,
        actorPlatformUserId: true,
        metadata: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  return { sessions, events };
}

async function assertNoSoleOwnedOrganizations(
  tx: Prisma.TransactionClient,
  environmentId: string,
  targetUserId: string,
): Promise<void> {
  const memberships = await tx.organizationMember.findMany({
    where: {
      userId: targetUserId,
      role: "OWNER",
      organization: { environmentId },
    },
    select: { organizationId: true },
  });

  for (const membership of memberships) {
    const otherOwners = await tx.organizationMember.count({
      where: {
        organizationId: membership.organizationId,
        role: "OWNER",
        userId: { not: targetUserId },
      },
    });

    if (otherOwners === 0) {
      throw new CustomerUserManagementError(
        "Transfer organization ownership before deleting this account.",
        "CONFLICT",
      );
    }
  }
}

export async function scheduleCustomerUserDeletion(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  userAgent?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    await requireCustomerUserPermission(tx, {
      actorPlatformUserId: input.actorPlatformUserId,
      environmentId: input.environmentId,
      permission: "users.manage",
    });

    const target = await tx.authUser.findFirst({
      where: {
        id: input.targetUserId,
        environmentId: input.environmentId,
        deletedAt: null,
      },
      select: { id: true, disabledAt: true },
    });

    if (!target) {
      throw new CustomerUserManagementError(
        "Customer account not found.",
        "NOT_FOUND",
      );
    }

    await assertNoSoleOwnedOrganizations(
      tx,
      input.environmentId,
      input.targetUserId,
    );

    const now = new Date();
    const result = await tx.authUser.updateMany({
      where: {
        id: input.targetUserId,
        environmentId: input.environmentId,
        deletedAt: null,
      },
      data: {
        disabledAt: now,
        deletedAt: now,
        disabledBeforeDeletionAt: target.disabledAt,
      },
    });

    if (result.count !== 1) {
      throw new CustomerUserManagementError(
        "Customer account not found.",
        "NOT_FOUND",
      );
    }

    await tx.authSession.updateMany({
      where: {
        environmentId: input.environmentId,
        userId: input.targetUserId,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });
    await tx.authRefreshToken.updateMany({
      where: {
        environmentId: input.environmentId,
        session: { is: { userId: input.targetUserId } },
        revokedAt: null,
      },
      data: { revokedAt: now },
    });
    await tx.adminImpersonation.updateMany({
      where: {
        environmentId: input.environmentId,
        targetUserId: input.targetUserId,
        endedAt: null,
      },
      data: { endedAt: now },
    });
    await tx.verificationToken.updateMany({
      where: {
        environmentId: input.environmentId,
        userId: input.targetUserId,
        consumedAt: null,
      },
      data: { consumedAt: now },
    });
    await writeCustomerUserAudit(tx, {
      environmentId: input.environmentId,
      actorPlatformUserId: input.actorPlatformUserId,
      targetUserId: input.targetUserId,
      action: "customer_user.deletion_scheduled",
      metadata: { retentionDays: DELETED_USER_RETENTION_DAYS },
      userAgent: input.userAgent,
    });

    return { id: target.id, deletedAt: now };
  });
}

export async function restoreCustomerUser(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  userAgent?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    await requireCustomerUserPermission(tx, {
      actorPlatformUserId: input.actorPlatformUserId,
      environmentId: input.environmentId,
      permission: "users.manage",
    });

    const cutoff = retentionCutoff(new Date());
    const target = await tx.authUser.findFirst({
      where: {
        id: input.targetUserId,
        environmentId: input.environmentId,
        deletedAt: { gt: cutoff },
      },
      select: { id: true, disabledBeforeDeletionAt: true },
    });

    if (!target) {
      const exists = await tx.authUser.findFirst({
        where: { id: input.targetUserId, environmentId: input.environmentId },
        select: { id: true, deletedAt: true },
      });

      if (!exists) {
        throw new CustomerUserManagementError(
          "Customer account not found.",
          "NOT_FOUND",
        );
      }

      throw new CustomerUserManagementError(
        "The customer account is outside the recovery period.",
        "RETENTION_EXPIRED",
      );
    }

    const result = await tx.authUser.updateMany({
      where: {
        id: target.id,
        environmentId: input.environmentId,
        deletedAt: { gt: cutoff },
      },
      data: {
        deletedAt: null,
        disabledAt: target.disabledBeforeDeletionAt,
        disabledBeforeDeletionAt: null,
      },
    });

    if (result.count !== 1) {
      throw new CustomerUserManagementError(
        "The customer account could not be restored.",
        "CONFLICT",
      );
    }

    await writeCustomerUserAudit(tx, {
      environmentId: input.environmentId,
      actorPlatformUserId: input.actorPlatformUserId,
      targetUserId: input.targetUserId,
      action: "customer_user.deletion_restored",
      metadata: { retentionDays: DELETED_USER_RETENTION_DAYS },
      userAgent: input.userAgent,
    });

    return {
      id: input.targetUserId,
      deletedAt: null,
      disabledAt: target.disabledBeforeDeletionAt,
    };
  });
}

export async function purgeExpiredCustomerUsers(input?: {
  limit?: number;
}) {
  const limit = input?.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new CustomerUserManagementError(
      "Purge batch size must be between 1 and 500.",
      "INVALID_INPUT",
    );
  }

  const cutoff = retentionCutoff(new Date());
  const expiredUsers = await prisma.authUser.findMany({
    where: { deletedAt: { lte: cutoff } },
    select: { id: true, environmentId: true },
    orderBy: { deletedAt: "asc" },
    take: limit,
  });

  let deletedCount = 0;
  for (const user of expiredUsers) {
    const deleted = await prisma.$transaction(async (tx) => {
      const result = await tx.authUser.deleteMany({
        where: {
          id: user.id,
          environmentId: user.environmentId,
          deletedAt: { lte: cutoff },
        },
      });

      if (result.count !== 1) return false;

      await tx.adminImpersonation.deleteMany({
        where: {
          environmentId: user.environmentId,
          targetUserId: user.id,
        },
      });

      await writeCustomerUserAudit(tx, {
        environmentId: user.environmentId,
        targetUserId: user.id,
        action: "customer_user.retention_purged",
        metadata: { retentionDays: DELETED_USER_RETENTION_DAYS },
      });

      return true;
    });

    if (deleted) deletedCount += 1;
  }

  return { deletedCount, hasMore: expiredUsers.length === limit };
}

export async function bulkSetCustomerUsersDisabledState(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserIds: string[];
  disabled: boolean;
  userAgent?: string | null;
}) {
  const uniqueIds = isStringArray(input.targetUserIds)
    ? [...new Set(input.targetUserIds.map((id) => id.trim()))]
    : [];

  if (
    !input.actorPlatformUserId?.trim() ||
    !input.environmentId?.trim() ||
    uniqueIds.length === 0 ||
    uniqueIds.length > MAX_BULK_USER_IDS ||
    uniqueIds.some((id) => !id || id.length > 128) ||
    typeof input.disabled !== "boolean"
  ) {
    throw new CustomerUserManagementError(
      "Select between 1 and 100 valid customer accounts.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    await requireCustomerUserPermission(tx, {
      actorPlatformUserId: input.actorPlatformUserId,
      environmentId: input.environmentId,
      permission: "users.manage",
    });

    const targets = await tx.authUser.findMany({
      where: {
        id: { in: uniqueIds },
        environmentId: input.environmentId,
        deletedAt: null,
      },
      select: { id: true, disabledAt: true },
    });

    if (targets.length !== uniqueIds.length) {
      throw new CustomerUserManagementError(
        "One or more selected customer accounts are unavailable.",
        "NOT_FOUND",
      );
    }

    const changed = targets.filter((target) =>
      input.disabled ? target.disabledAt === null : target.disabledAt !== null,
    );
    if (changed.length === 0) {
      return { updatedCount: 0 };
    }

    const now = new Date();
    const updated = await tx.authUser.updateMany({
      where: {
        id: { in: changed.map((target) => target.id) },
        environmentId: input.environmentId,
        deletedAt: null,
        disabledAt: input.disabled ? null : { not: null },
      },
      data: { disabledAt: input.disabled ? now : null },
    });
    if (updated.count !== changed.length) {
      throw new CustomerUserManagementError(
        "Customer accounts changed before the bulk update completed.",
        "CONFLICT",
      );
    }

    if (input.disabled) {
      await tx.authSession.updateMany({
        where: {
          environmentId: input.environmentId,
          userId: { in: changed.map((target) => target.id) },
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await tx.authRefreshToken.updateMany({
        where: {
          environmentId: input.environmentId,
          session: { is: { userId: { in: changed.map((target) => target.id) } } },
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await tx.adminImpersonation.updateMany({
        where: {
          environmentId: input.environmentId,
          targetUserId: { in: changed.map((target) => target.id) },
          endedAt: null,
        },
        data: { endedAt: now },
      });
    }

    await tx.auditLog.createMany({
      data: changed.map((target) => ({
        environmentId: input.environmentId,
        actorPlatformUserId: input.actorPlatformUserId,
        action: input.disabled
          ? "customer_user.disabled"
          : "customer_user.reactivated",
        resourceType: "customer_user",
        resourceId: target.id,
        metadata: { bulk: true },
        userAgent: input.userAgent?.slice(0, 512) ?? null,
      })),
    });

    return { updatedCount: changed.length };
  });
}

export async function exportCustomerUsers(input: {
  actorPlatformUserId: string;
  environmentId: string;
  search?: string;
  status?: UserDirectoryStatus;
}) {
  const search = input.search?.trim() ?? "";
  const status = input.status ?? "all";
  if (search.length > 200) {
    throw new CustomerUserManagementError(
      "Search must be no more than 200 characters.",
      "INVALID_INPUT",
    );
  }

  await requireCustomerUserPermission(prisma, {
    actorPlatformUserId: input.actorPlatformUserId,
    environmentId: input.environmentId,
    permission: "users.read",
  });

  const users = await prisma.authUser.findMany({
    where: {
      environmentId: input.environmentId,
      ...(status === "deleted"
        ? { deletedAt: { not: null } }
        : { deletedAt: null }),
      ...(status === "active" ? { disabledAt: null } : {}),
      ...(status === "disabled" ? { disabledAt: { not: null } } : {}),
      ...(status === "verified" ? { emailVerifiedAt: { not: null } } : {}),
      ...(status === "unverified" ? { emailVerifiedAt: null } : {}),
      ...(search
        ? {
            OR: [
              { email: { contains: search, mode: "insensitive" } },
              { username: { contains: search, mode: "insensitive" } },
              { firstName: { contains: search, mode: "insensitive" } },
              { lastName: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      email: true,
      username: true,
      firstName: true,
      lastName: true,
      imageUrl: true,
      emailVerifiedAt: true,
      disabledAt: true,
      deletedAt: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { createdAt: "asc" },
    take: MAX_USER_EXPORT_ROWS + 1,
  });

  if (users.length > MAX_USER_EXPORT_ROWS) {
    throw new CustomerUserManagementError(
      "Export limit exceeded. Filter the customer list before exporting.",
      "EXPORT_LIMIT",
    );
  }

  await prisma.auditLog.create({
    data: {
      environmentId: input.environmentId,
      actorPlatformUserId: input.actorPlatformUserId,
      action: "customer_user.exported",
      resourceType: "customer_user_export",
      resourceId: input.environmentId,
      metadata: { rowCount: users.length, filtered: search.length > 0 },
    },
  });

  return users;
}

export async function startCustomerUserImpersonation(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  reason: string;
  userAgent?: string | null;
}) {
  const reason = input.reason?.trim();
  if (!reason || reason.length < 10 || reason.length > 500) {
    throw new CustomerUserManagementError(
      "Impersonation reason must be between 10 and 500 characters.",
      "INVALID_INPUT",
    );
  }

  const generated = generateSessionToken();
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + IMPERSONATION_TTL_SECONDS * 1000,
  );

  const impersonation = await prisma.$transaction(async (tx) => {
    await requireCustomerUserPermission(tx, {
      actorPlatformUserId: input.actorPlatformUserId,
      environmentId: input.environmentId,
      permission: "users.impersonate",
    });

    const target = await tx.authUser.findFirst({
      where: {
        id: input.targetUserId,
        environmentId: input.environmentId,
        disabledAt: null,
        deletedAt: null,
      },
      select: { id: true },
    });

    if (!target) {
      throw new CustomerUserManagementError(
        "Customer account is unavailable for impersonation.",
        "NOT_FOUND",
      );
    }

    const session = await tx.authSession.create({
      data: {
        environmentId: input.environmentId,
        userId: target.id,
        tokenHash: generated.tokenHash,
        expiresAt,
        userAgent: input.userAgent?.slice(0, 512) ?? null,
      },
      select: { id: true },
    });

    const record = await tx.adminImpersonation.create({
      data: {
        environmentId: input.environmentId,
        actorPlatformUserId: input.actorPlatformUserId,
        targetUserId: target.id,
        sessionId: session.id,
        reason,
        expiresAt,
      },
      select: {
        id: true,
        environmentId: true,
        targetUserId: true,
        sessionId: true,
        reason: true,
        startedAt: true,
        expiresAt: true,
      },
    });

    await writeCustomerUserAudit(tx, {
      environmentId: input.environmentId,
      actorPlatformUserId: input.actorPlatformUserId,
      targetUserId: target.id,
      action: "customer_user.impersonation_started",
      metadata: {
        impersonationId: record.id,
        reason,
        expiresAt: expiresAt.toISOString(),
      },
      userAgent: input.userAgent,
    });

    return record;
  });

  try {
    if (!impersonation.sessionId) {
      throw new CustomerUserManagementError(
        "Impersonation session could not be created.",
        "CONFLICT",
      );
    }

    const token = await issueAccessToken({
      environmentId: input.environmentId,
      userId: input.targetUserId,
      sessionId: impersonation.sessionId,
      sessionExpiresAt: expiresAt,
      scopes: ["profile:read"],
      ttlSeconds: IMPERSONATION_ACCESS_TOKEN_TTL_SECONDS,
      impersonation: {
        id: impersonation.id,
        actorPlatformUserId: input.actorPlatformUserId,
      },
    });

    await writeCustomerUserAudit(prisma, {
      environmentId: input.environmentId,
      actorPlatformUserId: input.actorPlatformUserId,
      targetUserId: input.targetUserId,
      action: "customer_user.impersonation_token_issued",
      metadata: {
        impersonationId: impersonation.id,
        expiresAt: token.expiresAt.toISOString(),
      },
    });

    return {
      impersonation,
      accessToken: token.accessToken,
      tokenExpiresAt: token.expiresAt,
    };
  } catch (error) {
    await endCustomerUserImpersonation({
      actorPlatformUserId: input.actorPlatformUserId,
      environmentId: input.environmentId,
      targetUserId: input.targetUserId,
      impersonationId: impersonation.id,
      userAgent: input.userAgent,
    });
    throw error;
  }
}

export async function issueCustomerUserImpersonationToken(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  impersonationId: string;
  userAgent?: string | null;
}) {
  await requireCustomerUserPermission(prisma, {
    actorPlatformUserId: input.actorPlatformUserId,
    environmentId: input.environmentId,
    permission: "users.impersonate",
  });

  const now = new Date();
  const record = await prisma.adminImpersonation.findFirst({
    where: {
      id: input.impersonationId,
      environmentId: input.environmentId,
      actorPlatformUserId: input.actorPlatformUserId,
      targetUserId: input.targetUserId,
      endedAt: null,
      expiresAt: { gt: now },
      sessionId: { not: null },
    },
    select: {
      id: true,
      sessionId: true,
      expiresAt: true,
    },
  });

  if (!record?.sessionId) {
    throw new CustomerUserManagementError(
      "Impersonation session is no longer active.",
      "NOT_FOUND",
    );
  }

  const session = await prisma.authSession.findFirst({
    where: {
      id: record.sessionId,
      environmentId: input.environmentId,
      userId: input.targetUserId,
      revokedAt: null,
      expiresAt: { gt: now },
    },
    select: { id: true, expiresAt: true },
  });

  if (!session) {
    throw new CustomerUserManagementError(
      "Impersonation session is no longer active.",
      "NOT_FOUND",
    );
  }

  const token = await issueAccessToken({
    environmentId: input.environmentId,
    userId: input.targetUserId,
    sessionId: session.id,
    sessionExpiresAt: session.expiresAt,
    scopes: ["profile:read"],
    ttlSeconds: IMPERSONATION_ACCESS_TOKEN_TTL_SECONDS,
    impersonation: {
      id: record.id,
      actorPlatformUserId: input.actorPlatformUserId,
    },
  });

  await writeCustomerUserAudit(prisma, {
    environmentId: input.environmentId,
    actorPlatformUserId: input.actorPlatformUserId,
    targetUserId: input.targetUserId,
    action: "customer_user.impersonation_token_issued",
    metadata: {
      impersonationId: record.id,
      expiresAt: token.expiresAt.toISOString(),
    },
    userAgent: input.userAgent,
  });

  return {
    accessToken: token.accessToken,
    expiresAt: token.expiresAt,
    impersonationExpiresAt: record.expiresAt,
  };
}

export async function endCustomerUserImpersonation(input: {
  actorPlatformUserId: string;
  environmentId: string;
  targetUserId: string;
  impersonationId: string;
  userAgent?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    await requireCustomerUserPermission(tx, {
      actorPlatformUserId: input.actorPlatformUserId,
      environmentId: input.environmentId,
      permission: "users.impersonate",
    });

    const record = await tx.adminImpersonation.findFirst({
      where: {
        id: input.impersonationId,
        environmentId: input.environmentId,
        actorPlatformUserId: input.actorPlatformUserId,
        targetUserId: input.targetUserId,
        endedAt: null,
      },
      select: { id: true, sessionId: true },
    });

    if (!record) {
      throw new CustomerUserManagementError(
        "Impersonation session not found.",
        "NOT_FOUND",
      );
    }

    const now = new Date();
    await tx.adminImpersonation.updateMany({
      where: {
        id: record.id,
        environmentId: input.environmentId,
        actorPlatformUserId: input.actorPlatformUserId,
        endedAt: null,
      },
      data: { endedAt: now },
    });

    if (record.sessionId) {
      await tx.authSession.updateMany({
        where: {
          id: record.sessionId,
          environmentId: input.environmentId,
          userId: input.targetUserId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
    }

    await writeCustomerUserAudit(tx, {
      environmentId: input.environmentId,
      actorPlatformUserId: input.actorPlatformUserId,
      targetUserId: input.targetUserId,
      action: "customer_user.impersonation_ended",
      metadata: { impersonationId: record.id },
      userAgent: input.userAgent,
    });

    return { id: record.id, endedAt: now };
  });
}
