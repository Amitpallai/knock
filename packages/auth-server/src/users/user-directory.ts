import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";

export type UserDirectoryStatus =
  | "all"
  | "active"
  | "disabled"
  | "verified"
  | "unverified"
  | "deleted";

export type ListCustomerUsersInput = {
  userId: string;
  environmentId: string;
  page?: number;
  pageSize?: number;
  search?: string;
  status?: UserDirectoryStatus;
};

export class UserDirectoryError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT",
  ) {
    super(message);
    this.name = "UserDirectoryError";
  }
}

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_SEARCH_LENGTH = 200;

export async function listCustomerUsers(input: ListCustomerUsersInput) {
  const userId = input.userId?.trim();
  const environmentId = input.environmentId?.trim();
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? DEFAULT_PAGE_SIZE;
  const search = input.search?.trim() ?? "";
  const status = input.status ?? "all";

  if (
    !userId ||
    !environmentId ||
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > MAX_PAGE_SIZE ||
    search.length > MAX_SEARCH_LENGTH ||
    ![
      "all",
      "active",
      "disabled",
      "verified",
      "unverified",
      "deleted",
    ].includes(status)
  ) {
    throw new UserDirectoryError("Invalid user directory input.", "INVALID_INPUT");
  }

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
    throw new UserDirectoryError("Environment not found.", "NOT_FOUND");
  }

  const role = environment.application.workspace.members[0]?.role;

  if (
    (role !== "OWNER" && role !== "ADMIN") ||
    !hasWorkspacePermission(role, "users.read")
  ) {
    throw new UserDirectoryError(
      "You do not have permission to read customer users.",
      "FORBIDDEN",
    );
  }

  const where = {
    environmentId,
    ...(status === "deleted" ? { deletedAt: { not: null } } : { deletedAt: null }),
    ...(status === "active" ? { disabledAt: null } : {}),
    ...(status === "disabled" ? { disabledAt: { not: null } } : {}),
    ...(status === "verified" ? { emailVerifiedAt: { not: null } } : {}),
    ...(status === "unverified" ? { emailVerifiedAt: null } : {}),
    ...(search
      ? {
          OR: [
            { email: { contains: search, mode: "insensitive" as const } },
            { username: { contains: search, mode: "insensitive" as const } },
            { firstName: { contains: search, mode: "insensitive" as const } },
            { lastName: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const [users, total] = await Promise.all([
    prisma.authUser.findMany({
      where,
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
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.authUser.count({ where }),
  ]);

  return {
    environment: {
      id: environment.id,
      type: environment.type,
      applicationId: environment.application.id,
      applicationName: environment.application.name,
    },
    users,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
      hasNextPage: page * pageSize < total,
      hasPreviousPage: page > 1,
    },
  };
}



export type SetCustomerUserDisabledStateInput = {
  userId: string;
  environmentId: string;
  targetUserId: string;
  disabled: boolean;
  userAgent?: string | null;
};

export async function setCustomerUserDisabledState(
  input: SetCustomerUserDisabledStateInput,
) {
  const userId = input.userId?.trim();
  const environmentId = input.environmentId?.trim();
  const targetUserId = input.targetUserId?.trim();

  if (
    !userId ||
    !environmentId ||
    !targetUserId ||
    typeof input.disabled !== "boolean"
  ) {
    throw new UserDirectoryError(
      "Invalid customer account management input.",
      "INVALID_INPUT",
    );
  }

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
    throw new UserDirectoryError("Environment not found.", "NOT_FOUND");
  }

  const role = environment.application.workspace.members[0]?.role;

  if (
    (role !== "OWNER" && role !== "ADMIN") ||
    !hasWorkspacePermission(role, "users.manage")
  ) {
    throw new UserDirectoryError(
      "You do not have permission to manage customer users.",
      "FORBIDDEN",
    );
  }

  return prisma.$transaction(async (tx) => {
    const target = await tx.authUser.findFirst({
      where: {
        id: targetUserId,
        environmentId,
      },
      select: {
        id: true,
        disabledAt: true,
        deletedAt: true,
      },
    });

    if (!target) {
      throw new UserDirectoryError(
        "Customer account not found.",
        "NOT_FOUND",
      );
    }

    if (target.deletedAt) {
      throw new UserDirectoryError(
        "Restore this account before changing its active status.",
        "INVALID_INPUT",
      );
    }


    if (input.disabled) {
      const now = new Date();

      if (!target.disabledAt) {
        const updated = await tx.authUser.updateMany({
          where: {
            id: targetUserId,
            environmentId,
            disabledAt: null,
          },
          data: { disabledAt: now },
        });
        if (updated.count !== 1) {
          throw new UserDirectoryError(
            "Customer account changed before the status update completed.",
            "CONFLICT",
          );
        }
      }

      // Disabling an account also invalidates its existing sessions.
      await tx.authSession.updateMany({
        where: {
          environmentId,
          userId: targetUserId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      await tx.authRefreshToken.updateMany({
        where: {
          environmentId,
          session: { is: { userId: targetUserId } },
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await tx.adminImpersonation.updateMany({
        where: {
          environmentId,
          targetUserId,
          endedAt: null,
        },
        data: { endedAt: now },
      });

      if (!target.disabledAt) {
        await tx.auditLog.create({
          data: {
            environmentId,
            actorPlatformUserId: userId,
            action: "customer_user.disabled",
            resourceType: "customer_user",
            resourceId: target.id,
            userAgent: input.userAgent?.slice(0, 512) ?? null,
          },
        });
      }

      return { id: target.id, disabledAt: target.disabledAt ?? now };
    }

    const nowDisabled = target.disabledAt;

    if (nowDisabled) {
      const updated = await tx.authUser.updateMany({
        where: {
          id: targetUserId,
          environmentId,
          disabledAt: { not: null },
        },
        data: { disabledAt: null },
      });
      if (updated.count !== 1) {
        throw new UserDirectoryError(
          "Customer account changed before the status update completed.",
          "CONFLICT",
        );
      }

      await tx.auditLog.create({
        data: {
          environmentId,
          actorPlatformUserId: userId,
          action: "customer_user.reactivated",
          resourceType: "customer_user",
          resourceId: target.id,
          userAgent: input.userAgent?.slice(0, 512) ?? null,
        },
      });
    }

    return { id: target.id, disabledAt: null };
  });
}

export type GetCustomerUserDetailsInput = {
  userId: string;
  environmentId: string;
  targetUserId: string;
};

export async function getCustomerUserDetails(input: GetCustomerUserDetailsInput) {
  const userId = input.userId?.trim();
  const environmentId = input.environmentId?.trim();
  const targetUserId = input.targetUserId?.trim();

  if (!userId || !environmentId || !targetUserId) {
    throw new UserDirectoryError("Invalid customer user details input.", "INVALID_INPUT");
  }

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
    throw new UserDirectoryError("Customer user not found.", "NOT_FOUND");
  }

  const role = environment.application.workspace.members[0]?.role;
  if (
    (role !== "OWNER" && role !== "ADMIN") ||
    !hasWorkspacePermission(role, "users.read")
  ) {
    throw new UserDirectoryError(
      "You do not have permission to read customer users.",
      "FORBIDDEN",
    );
  }

  const customer = await prisma.authUser.findFirst({
    where: {
      id: targetUserId,
      environmentId,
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
  });

  if (!customer) {
    throw new UserDirectoryError("Customer user not found.", "NOT_FOUND");
  }

  return customer;
}
