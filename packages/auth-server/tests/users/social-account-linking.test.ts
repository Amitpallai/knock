import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    $transaction: vi.fn(),
    authUser: {
      findFirst: vi.fn(),
    },
    authIdentity: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
  consumeRateLimit: vi.fn(),
  verifyPassword: vi.fn(),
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
  listLinkedSocialAccounts,
  linkSocialAccount,
  unlinkSocialAccount,
  SocialAccountLinkingError,
} from "../../src/users/social-account-linking";

const environmentId = "env_test_123";
const userId = "user_test_123";
const password = "Correct-Horse-Battery-123!";

const activeUser = {
  id: userId,
  password: {
    passwordHash: "argon2-test-hash",
  },
};

const identity = {
  id: "identity_test_123",
  provider: "google",
  providerEmail: "user@example.com",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

function allowRateLimit() {
  mocks.consumeRateLimit.mockResolvedValue({
    allowed: true,
    limit: 5,
    remaining: 4,
    retryAfterSeconds: 0,
  });
}

function activePasswordUser() {
  mocks.prisma.authUser.findFirst.mockResolvedValue(activeUser);
  mocks.verifyPassword.mockResolvedValue(true);
}

describe("social account linking", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (callback) => callback(mocks.prisma));
    allowRateLimit();
    activePasswordUser();

    mocks.prisma.authIdentity.findMany.mockResolvedValue([identity]);
    mocks.prisma.authIdentity.findUnique.mockResolvedValue(null);
    mocks.prisma.authIdentity.findFirst.mockResolvedValue(identity);
    mocks.prisma.authIdentity.create.mockResolvedValue(identity);
    mocks.prisma.authIdentity.count.mockResolvedValue(2);
    mocks.prisma.authIdentity.deleteMany.mockResolvedValue({ count: 1 });
  });

  it("lists only Google and GitHub identities for the requested user", async () => {
    const result = await listLinkedSocialAccounts({
      environmentId,
      userId,
    });

    expect(result).toEqual([identity]);
    expect(mocks.prisma.authIdentity.findMany).toHaveBeenCalledWith({
      where: {
        environmentId,
        userId,
        provider: { in: ["google", "github"] },
      },
      select: {
        id: true,
        provider: true,
        providerEmail: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    });
  });

  it("rejects listing identities for a missing or disabled user", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(null);

    await expect(
      listLinkedSocialAccounts({ environmentId, userId }),
    ).rejects.toMatchObject({
      code: "USER_NOT_FOUND",
    });

    expect(mocks.prisma.authIdentity.findMany).not.toHaveBeenCalled();
  });

  it("links a verified provider identity after password reauthentication", async () => {
    const result = await linkSocialAccount({
      environmentId,
      userId,
      password,
      provider: "google",
      providerUserId: "google-sub-123",
      email: "User@Example.com",
    });

    expect(result).toEqual({
      provider: "google",
      providerEmail: "user@example.com",
    });

    expect(mocks.consumeRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: "social-account:link",
        identifier: `${environmentId}:${userId}`,
        limit: 5,
        windowSeconds: 900,
      }),
    );

    expect(mocks.verifyPassword).toHaveBeenCalledWith(
      password,
      "argon2-test-hash",
    );

    expect(mocks.prisma.authIdentity.create).toHaveBeenCalledWith({
      data: {
        environmentId,
        userId,
        provider: "google",
        providerUserId: "google-sub-123",
        providerEmail: "user@example.com",
      },
      select: {
        id: true,
        provider: true,
        providerEmail: true,
        createdAt: true,
      },
    });
  });

  it("checks the rate limit before looking up or verifying the password", async () => {
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: false,
      limit: 5,
      remaining: 0,
      retryAfterSeconds: 120,
    });

    await expect(
      linkSocialAccount({
        environmentId,
        userId,
        password,
        provider: "google",
        providerUserId: "google-sub-123",
        email: "user@example.com",
      }),
    ).rejects.toMatchObject({
      name: "RateLimitExceededError",
      retryAfterSeconds: 120,
    });

    expect(mocks.prisma.authUser.findFirst).not.toHaveBeenCalled();
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.prisma.authIdentity.create).not.toHaveBeenCalled();
  });

  it("rejects an incorrect password without creating an identity", async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(
      linkSocialAccount({
        environmentId,
        userId,
        password: "incorrect-password",
        provider: "google",
        providerUserId: "google-sub-123",
        email: "user@example.com",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_PASSWORD",
    });

    expect(mocks.prisma.authIdentity.create).not.toHaveBeenCalled();
  });

  it("rejects an identity already linked to this same account", async () => {
    mocks.prisma.authIdentity.findUnique.mockResolvedValue({ userId });

    await expect(
      linkSocialAccount({
        environmentId,
        userId,
        password,
        provider: "google",
        providerUserId: "google-sub-123",
        email: "user@example.com",
      }),
    ).rejects.toMatchObject({
      code: "IDENTITY_ALREADY_LINKED",
    });

    expect(mocks.prisma.authIdentity.create).not.toHaveBeenCalled();
  });

  it("rejects an identity owned by a different account", async () => {
    mocks.prisma.authIdentity.findUnique.mockResolvedValue({
      userId: "another-user",
    });

    await expect(
      linkSocialAccount({
        environmentId,
        userId,
        password,
        provider: "google",
        providerUserId: "google-sub-123",
        email: "user@example.com",
      }),
    ).rejects.toMatchObject({
      code: "IDENTITY_CONFLICT",
    });

    expect(mocks.prisma.authIdentity.create).not.toHaveBeenCalled();
  });

  it("maps a concurrent unique-constraint collision to an identity conflict", async () => {
    mocks.prisma.authIdentity.create.mockRejectedValue({
      code: "P2002",
    });

    await expect(
      linkSocialAccount({
        environmentId,
        userId,
        password,
        provider: "github",
        providerUserId: "github-user-123",
        email: "user@example.com",
      }),
    ).rejects.toMatchObject({
      code: "IDENTITY_CONFLICT",
    });
  });

  it("rejects invalid provider profile input", async () => {
    await expect(
      linkSocialAccount({
        environmentId,
        userId,
        password,
        provider: "google",
        providerUserId: "google-sub-123",
        email: "not-an-email",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.authIdentity.create).not.toHaveBeenCalled();
  });

  it("unlinks only the selected identity owned by the current user", async () => {
    const result = await unlinkSocialAccount({
      environmentId,
      userId,
      password,
      provider: "google",
    });

    expect(result).toEqual({
      provider: "google",
      unlinked: true,
    });

    expect(mocks.prisma.authIdentity.deleteMany).toHaveBeenCalledWith({
      where: {
        id: identity.id,
        environmentId,
        userId,
      },
    });

    expect(mocks.consumeRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: "social-account:unlink",
        identifier: `${environmentId}:${userId}`,
      }),
    );
  });

  it("rejects unlinking a provider that is not linked", async () => {
    mocks.prisma.authIdentity.findFirst.mockResolvedValue(null);

    await expect(
      unlinkSocialAccount({
        environmentId,
        userId,
        password,
        provider: "github",
      }),
    ).rejects.toMatchObject({
      code: "IDENTITY_NOT_FOUND",
    });

    expect(mocks.prisma.authIdentity.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects an incorrect password when unlinking", async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(
      unlinkSocialAccount({
        environmentId,
        userId,
        password: "incorrect-password",
        provider: "google",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_PASSWORD",
    });

    expect(mocks.prisma.authIdentity.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects unlinking when the identity was concurrently removed", async () => {
    mocks.prisma.authIdentity.deleteMany.mockResolvedValue({ count: 0 });

    await expect(
      unlinkSocialAccount({
        environmentId,
        userId,
        password,
        provider: "google",
      }),
    ).rejects.toMatchObject({
      code: "IDENTITY_NOT_FOUND",
    });
  });

  it("requires password reauthentication for passwordless accounts", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue({
      id: userId,
      password: null,
    });

    await expect(
      linkSocialAccount({
        environmentId,
        userId,
        password,
        provider: "google",
        providerUserId: "google-sub-123",
        email: "user@example.com",
      }),
    ).rejects.toMatchObject({
      code: "REAUTHENTICATION_REQUIRED",
    });

    expect(mocks.prisma.authIdentity.create).not.toHaveBeenCalled();
  });
});
