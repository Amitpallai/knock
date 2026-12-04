import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    authUser: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  tx: {
    organizationMember: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    authUser: {
      updateMany: vi.fn(),
    },
    authSession: { updateMany: vi.fn() },
    authRefreshToken: { updateMany: vi.fn() },
    adminImpersonation: { updateMany: vi.fn() },
    verificationToken: { updateMany: vi.fn() },
    auditLog: { create: vi.fn() },
  },
  verifyPassword: vi.fn(),
  consumeRateLimit: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("@knock/auth-core", () => ({
  verifyPassword: mocks.verifyPassword,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

import {
  getUserProfile,
  updateUserProfile,
  deleteUserAccount,
  UserProfileError,
} from "../../src/users/user-profile";

const environmentId = "env_test_123";
const userId = "user_test_123";
const password = "StrongPassword123!";

const profile = {
  id: userId,
  environmentId,
  email: "user@example.com",
  username: "testuser",
  firstName: "Test",
  lastName: "User",
  imageUrl: null,
  emailVerifiedAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
};

function setupTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (
      callback: (tx: typeof mocks.tx) => Promise<unknown>,
    ) => callback(mocks.tx),
  );

  mocks.tx.organizationMember.findMany.mockResolvedValue([]);
  mocks.tx.organizationMember.count.mockResolvedValue(1);
  mocks.tx.authUser.updateMany.mockResolvedValue({ count: 1 });
}

describe("user profile", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setupTransaction();
  });

  it("retrieves a safe profile without password credentials", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(profile);

    await expect(
      getUserProfile(environmentId, userId),
    ).resolves.toEqual(profile);

    expect(mocks.prisma.authUser.findFirst).toHaveBeenCalledWith({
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
  });

  it("returns null when the user does not exist in the environment", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(null);

    await expect(
      getUserProfile(environmentId, userId),
    ).resolves.toBeNull();
  });

  it("normalizes profile fields before updating", async () => {
    mocks.prisma.authUser.updateMany.mockResolvedValue({ count: 1 });
    mocks.prisma.authUser.findFirst.mockResolvedValue(profile);

    await updateUserProfile(environmentId, userId, {
      firstName: "  Jane  ",
      lastName: "  Doe ",
      username: "  Jane_Doe ",
      imageUrl: "  https://example.com/avatar.png  ",
    });

    expect(mocks.prisma.authUser.updateMany).toHaveBeenCalledWith({
      where: {
        id: userId,
        environmentId,
        disabledAt: null,
        deletedAt: null,
      },
      data: {
        firstName: "Jane",
        lastName: "Doe",
        username: "jane_doe",
        imageUrl: "https://example.com/avatar.png",
      },
    });
  });

  it("converts empty optional profile fields to null", async () => {
    mocks.prisma.authUser.updateMany.mockResolvedValue({ count: 1 });
    mocks.prisma.authUser.findFirst.mockResolvedValue(profile);

    await updateUserProfile(environmentId, userId, {
      firstName: " ",
      lastName: "",
      username: " ",
      imageUrl: " ",
    });

    expect(mocks.prisma.authUser.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          firstName: null,
          lastName: null,
          username: null,
          imageUrl: null,
        },
      }),
    );
  });

  it("rejects a duplicate username", async () => {
    mocks.prisma.authUser.updateMany.mockRejectedValue({
      code: "P2002",
    });

    await expect(
      updateUserProfile(environmentId, userId, {
        username: "already-used",
      }),
    ).rejects.toMatchObject({
      code: "USERNAME_TAKEN",
    });
  });

  it("rejects usernames outside the supported format", async () => {
    await expect(
      updateUserProfile(environmentId, userId, {
        username: "invalid username",
      }),
    ).rejects.toMatchObject({
      code: "USERNAME_INVALID",
    });

    expect(mocks.prisma.authUser.updateMany).not.toHaveBeenCalled();
  });

  it("rejects updating a missing or disabled user", async () => {
    mocks.prisma.authUser.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      updateUserProfile(environmentId, userId, {
        firstName: "Jane",
      }),
    ).rejects.toMatchObject({
      code: "USER_NOT_FOUND",
    });
  });
});

describe("account deletion", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setupTransaction();

    mocks.prisma.authUser.findFirst.mockResolvedValue({
      id: userId,
      password: {
        passwordHash: "stored-password-hash",
      },
    });

    mocks.verifyPassword.mockResolvedValue(true);
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 3,
      retryAfterSeconds: 3600,
    });
  });

  it("rate limits account deletion by environment and user before password verification", async () => {
    await deleteUserAccount({
      environmentId,
      userId,
      password,
    });

    expect(mocks.consumeRateLimit).toHaveBeenCalledWith({
      namespace: "account-deletion:user",
      identifier: `${environmentId}:${userId}`,
      limit: 3,
      windowSeconds: 3600,
    });
  });

  it("rejects a rate-limited deletion before password verification or database lookup", async () => {
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: false,
      limit: 3,
      retryAfterSeconds: 240,
    });

    await expect(
      deleteUserAccount({
        environmentId,
        userId,
        password,
      }),
    ).rejects.toMatchObject({
      name: "RateLimitExceededError",
      limit: 3,
      retryAfterSeconds: 240,
    });

    expect(mocks.prisma.authUser.findFirst).not.toHaveBeenCalled();
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("requires an existing active account", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(null);

    await expect(
      deleteUserAccount({
        environmentId,
        userId,
        password,
      }),
    ).rejects.toMatchObject({
      code: "USER_NOT_FOUND",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("requires a password credential", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue({
      id: userId,
      password: null,
    });

    await expect(
      deleteUserAccount({
        environmentId,
        userId,
        password,
      }),
    ).rejects.toMatchObject({
      code: "REAUTHENTICATION_REQUIRED",
    });

    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an incorrect password", async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(
      deleteUserAccount({
        environmentId,
        userId,
        password,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_PASSWORD",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("prevents deletion when the user is the only organization owner", async () => {
    mocks.tx.organizationMember.findMany.mockResolvedValue([
      { organizationId: "org_123" },
    ]);
    mocks.tx.organizationMember.count.mockResolvedValue(0);

    await expect(
      deleteUserAccount({
        environmentId,
        userId,
        password,
      }),
    ).rejects.toMatchObject({
      code: "SOLE_ORGANIZATION_OWNER",
    });

    expect(mocks.tx.authUser.updateMany).not.toHaveBeenCalled();
  });

  it("allows deletion when another organization owner exists", async () => {
    mocks.tx.organizationMember.findMany.mockResolvedValue([
      { organizationId: "org_123" },
    ]);
    mocks.tx.organizationMember.count.mockResolvedValue(1);

    await expect(
      deleteUserAccount({
        environmentId,
        userId,
        password,
      }),
    ).resolves.toBe(true);

    expect(mocks.tx.organizationMember.count).toHaveBeenCalledWith({
      where: {
        organizationId: "org_123",
        role: "OWNER",
        userId: {
          not: userId,
        },
      },
    });

    expect(mocks.tx.authUser.updateMany).toHaveBeenCalledWith({
      where: {
        id: userId,
        environmentId,
        disabledAt: null,
        deletedAt: null,
      },
      data: expect.objectContaining({
        deletedAt: expect.any(Date),
        disabledAt: expect.any(Date),
      }),
    });
  });

  it("deletes accounts that do not own organizations", async () => {
    mocks.tx.organizationMember.findMany.mockResolvedValue([]);

    await expect(
      deleteUserAccount({
        environmentId,
        userId,
        password,
      }),
    ).resolves.toBe(true);

    expect(mocks.tx.authUser.updateMany).toHaveBeenCalledTimes(1);
  });

  it("uses a serializable transaction for account deletion", async () => {
    await deleteUserAccount({
      environmentId,
      userId,
      password,
    });

    expect(mocks.prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      {
        isolationLevel: "Serializable",
      },
    );
  });

  it("rejects deletion if the user disappears before the transaction", async () => {
    mocks.tx.authUser.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      deleteUserAccount({
        environmentId,
        userId,
        password,
      }),
    ).rejects.toMatchObject({
      code: "USER_NOT_FOUND",
    });
  });
});
