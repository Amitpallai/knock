import { prisma } from "database";
import { verifyPassword } from "@knock/auth-core";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";
import { isValidUsername, normalizeUsername } from "./username";

export class UserProfileError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "UserProfileError";
  }
}

export interface UpdateUserProfileInput {
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  imageUrl?: string | null;
}

export async function getUserProfile(
  environmentId: string,
  userId: string,
) {
  return prisma.authUser.findFirst({
    where: {
      id: userId,
      environmentId,
      disabledAt: null,
      deletedAt: null,
    },
    select: {
      id: true,
      environmentId: true,
      email: true,
      username: true,
      firstName: true,
      lastName: true,
      imageUrl: true,
      emailVerifiedAt: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}

export async function updateUserProfile(
  environmentId: string,
  userId: string,
  input: UpdateUserProfileInput,
) {
  const data: UpdateUserProfileInput = {};

  if (input.firstName !== undefined) {
    data.firstName = input.firstName?.trim() || null;
  }

  if (input.lastName !== undefined) {
    data.lastName = input.lastName?.trim() || null;
  }

  if (input.username !== undefined) {
    const normalizedUsername = input.username
      ? normalizeUsername(input.username)
      : "";
    const username = normalizedUsername || null;

    if (username && !isValidUsername(username)) {
      throw new UserProfileError(
        "Username must be 3-30 characters and contain only letters, numbers, underscores, or hyphens.",
        "USERNAME_INVALID",
      );
    }

    data.username = username;
  }

  if (input.imageUrl !== undefined) {
    data.imageUrl = input.imageUrl?.trim() || null;
  }

  try {
    const result = await prisma.authUser.updateMany({
      where: {
        id: userId,
        environmentId,
        disabledAt: null,
        deletedAt: null,
      },
      data,
    });

    if (result.count !== 1) {
      throw new UserProfileError("User not found.", "USER_NOT_FOUND");
    }

    return getUserProfile(environmentId, userId);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new UserProfileError(
        "That username is already in use.",
        "USERNAME_TAKEN",
      );
    }

    throw error;
  }
}

export async function deleteUserAccount(input: {
  environmentId: string;
  userId: string;
  password: string;
}) {
  const rateLimit = await consumeRateLimit({
    namespace: "account-deletion:user",
    identifier: `${input.environmentId}:${input.userId}`,
    limit: 3,
    windowSeconds: 3600,
  });

  if (!rateLimit.allowed) {
    throw new RateLimitExceededError(
      rateLimit.limit,
      rateLimit.retryAfterSeconds,
    );
  }

  const user = await prisma.authUser.findFirst({
    where: {
      id: input.userId,
      environmentId: input.environmentId,
      disabledAt: null,
      deletedAt: null,
    },
    select: {
      id: true,
      password: {
        select: {
          passwordHash: true,
        },
      },
    },
  });

  if (!user) {
    throw new UserProfileError("User not found.", "USER_NOT_FOUND");
  }

  if (!user.password) {
    throw new UserProfileError(
      "This account requires a supported re-authentication method before deletion.",
      "REAUTHENTICATION_REQUIRED",
    );
  }

  const validPassword = await verifyPassword(
    input.password,
    user.password.passwordHash,
  );

  if (!validPassword) {
    throw new UserProfileError(
      "Password confirmation failed.",
      "INVALID_PASSWORD",
    );
  }

  await prisma.$transaction(
    async (tx) => {
      const ownedOrganizations = await tx.organizationMember.findMany({
        where: {
          userId: input.userId,
          role: "OWNER",
          organization: {
            environmentId: input.environmentId,
          },
        },
        select: {
          organizationId: true,
        },
      });

      for (const membership of ownedOrganizations) {
        const otherOwners = await tx.organizationMember.count({
          where: {
            organizationId: membership.organizationId,
            role: "OWNER",
            userId: {
              not: input.userId,
            },
          },
        });

        if (otherOwners === 0) {
          throw new UserProfileError(
            "Transfer organization ownership before deleting this account.",
            "SOLE_ORGANIZATION_OWNER",
          );
        }
      }

      const now = new Date();
      const deleted = await tx.authUser.updateMany({
        where: {
          id: input.userId,
          environmentId: input.environmentId,
          disabledAt: null,
          deletedAt: null,
        },
        data: {
          disabledAt: now,
          deletedAt: now,
          disabledBeforeDeletionAt: null,
        },
      });

      if (deleted.count !== 1) {
        throw new UserProfileError(
          "User not found.",
          "USER_NOT_FOUND",
        );
      }

      await tx.authSession.updateMany({
        where: {
          environmentId: input.environmentId,
          userId: input.userId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await tx.authRefreshToken.updateMany({
        where: {
          environmentId: input.environmentId,
          session: { is: { userId: input.userId } },
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      await tx.adminImpersonation.updateMany({
        where: {
          environmentId: input.environmentId,
          targetUserId: input.userId,
          endedAt: null,
        },
        data: { endedAt: now },
      });
      await tx.verificationToken.updateMany({
        where: {
          environmentId: input.environmentId,
          userId: input.userId,
          consumedAt: null,
        },
        data: { consumedAt: now },
      });
      await tx.auditLog.create({
        data: {
          environmentId: input.environmentId,
          actorUserId: input.userId,
          action: "customer_user.deletion_scheduled",
          resourceType: "customer_user",
          resourceId: input.userId,
          metadata: { retentionDays: 30 },
        },
      });
    },
    {
      isolationLevel: "Serializable",
    },
  );

  return true;
}
