import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    authIdentity: {
      findUnique: vi.fn(),
    },
    authUser: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  tx: {
    authUser: {
      create: vi.fn(),
    },
    authIdentity: {
      create: vi.fn(),
    },
  },
  createSession: vi.fn(),
  createMfaChallenge: vi.fn(),
  consumeRateLimit: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    ...mocks.prisma,
    organizationSsoDomain: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
  },
}));

vi.mock("../../src/sessions/create-session", () => ({
  createSession: mocks.createSession,
}));

vi.mock("../../src/mfa/challenges", () => ({
  createMfaChallenge: mocks.createMfaChallenge,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

import {
  signInWithSocialIdentity,
  SocialIdentityError,
} from "../../src/users/social-identity";

const environmentId = "env_test_123";
const userId = "user_test_123";

const input = {
  environmentId,
  provider: "google" as const,
  providerUserId: "google-sub-123",
  email: "User@Example.com",
  emailVerified: true,
  firstName: "Test",
  lastName: "User",
  imageUrl: "https://example.com/avatar.png",
  ipAddress: "127.0.0.1",
  userAgent: "Vitest",
  mfaContext: {
    environmentId,
    state: "client-state",
  },
};

const safeUser = {
  id: userId,
  environmentId,
  email: "user@example.com",
  username: null,
  firstName: "Test",
  lastName: "User",
  imageUrl: "https://example.com/avatar.png",
  emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

const existingIdentityUser = {
  ...safeUser,
  disabledAt: null,
  mfaCredential: null,
};

function allowRateLimits() {
  mocks.consumeRateLimit.mockResolvedValue({
    allowed: true,
    limit: 10,
    remaining: 9,
    retryAfterSeconds: 0,
  });
}

function setupTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );

  mocks.tx.authUser.create.mockResolvedValue(safeUser);
  mocks.tx.authIdentity.create.mockResolvedValue({ id: "identity_test_123" });
}

describe("social identity sign-in", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allowRateLimits();
    setupTransaction();

    mocks.prisma.authIdentity.findUnique.mockResolvedValue(null);
    mocks.prisma.authUser.findFirst.mockResolvedValue(null);
    mocks.createSession.mockResolvedValue({
      token: "session-token",
      session: { id: "session_test_123" },
    });
    mocks.createMfaChallenge.mockResolvedValue({
      challengeToken: "mfa-challenge-token",
      expiresIn: 300,
    });
  });

  it("creates a new verified social account and session", async () => {
    const result = await signInWithSocialIdentity(input);

    expect(result).toMatchObject({
      mfaRequired: false,
      user: safeUser,
      session: {
        token: "session-token",
      },
    });

    expect(mocks.tx.authUser.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          environmentId,
          email: "user@example.com",
          normalizedEmail: "user@example.com",
          emailVerifiedAt: expect.any(Date),
        }),
      }),
    );

    expect(mocks.tx.authIdentity.create).toHaveBeenCalledWith({
      data: {
        environmentId,
        userId,
        provider: "google",
        providerUserId: "google-sub-123",
        providerEmail: "user@example.com",
      },
    });

    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        userId,
        ipAddress: "127.0.0.1",
        userAgent: "Vitest",
      }),
    );
  });

  it("normalizes the email and sanitizes profile fields", async () => {
    await signInWithSocialIdentity({
      ...input,
      firstName: "  Jane  ",
      lastName: "  Doe ",
      imageUrl: "http://insecure.example/avatar.png",
    });

    expect(mocks.tx.authUser.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: "user@example.com",
          normalizedEmail: "user@example.com",
          firstName: "Jane",
          lastName: "Doe",
          imageUrl: null,
        }),
      }),
    );
  });

  it("signs in through an already-linked identity", async () => {
    mocks.prisma.authIdentity.findUnique.mockResolvedValue({
      user: existingIdentityUser,
    });

    const result = await signInWithSocialIdentity(input);

    expect(result).toMatchObject({
      mfaRequired: false,
      user: safeUser,
    });

    expect(mocks.prisma.authUser.findFirst).not.toHaveBeenCalled();
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.createSession).toHaveBeenCalledOnce();
  });

  it("never automatically links a matching existing email", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue({
      id: "existing-password-user",
    });

    await expect(signInWithSocialIdentity(input)).rejects.toMatchObject({
      code: "ACCOUNT_LINK_REQUIRED",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects disabled accounts", async () => {
    mocks.prisma.authIdentity.findUnique.mockResolvedValue({
      user: {
        ...existingIdentityUser,
        disabledAt: new Date(),
      },
    });

    await expect(signInWithSocialIdentity(input)).rejects.toMatchObject({
      code: "USER_DISABLED",
    });

    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("requires MFA before creating a session", async () => {
    mocks.prisma.authIdentity.findUnique.mockResolvedValue({
      user: {
        ...existingIdentityUser,
        mfaCredential: {
          enabledAt: new Date(),
        },
      },
    });

    const result = await signInWithSocialIdentity(input);

    expect(result).toEqual({
      mfaRequired: true,
      challengeToken: "mfa-challenge-token",
      expiresIn: 300,
    });

    expect(mocks.createMfaChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        userId,
        context: input.mfaContext,
      }),
    );

    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects unverified provider email addresses", async () => {
    await expect(
      signInWithSocialIdentity({
        ...input,
        emailVerified: false,
      }),
    ).rejects.toBeInstanceOf(SocialIdentityError);

    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects malformed provider profiles", async () => {
    await expect(
      signInWithSocialIdentity({
        ...input,
        providerUserId: "",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_PROVIDER_PROFILE",
    });

    await expect(
      signInWithSocialIdentity({
        ...input,
        email: "not-an-email",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_PROVIDER_PROFILE",
    });
  });

  it("rejects a concurrent identity or email uniqueness collision", async () => {
    mocks.prisma.$transaction.mockRejectedValue({
      code: "P2002",
    });

    await expect(signInWithSocialIdentity(input)).rejects.toMatchObject({
      code: "IDENTITY_CONFLICT",
    });

    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("does not create a session if MFA challenge creation fails", async () => {
    mocks.prisma.authIdentity.findUnique.mockResolvedValue({
      user: {
        ...existingIdentityUser,
        mfaCredential: {
          enabledAt: new Date(),
        },
      },
    });

    mocks.createMfaChallenge.mockRejectedValue(
      new Error("MFA service unavailable"),
    );

    await expect(signInWithSocialIdentity(input)).rejects.toThrow(
      "MFA service unavailable",
    );

    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("enforces rate limits before looking up an identity", async () => {
    mocks.consumeRateLimit.mockResolvedValueOnce({
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 60,
    });

    await expect(signInWithSocialIdentity(input)).rejects.toThrow();

    expect(mocks.prisma.authIdentity.findUnique).not.toHaveBeenCalled();
  });

  it("does not create a session if the user belongs to a different environment", async () => {
    mocks.prisma.authIdentity.findUnique.mockResolvedValue({
      user: {
        ...existingIdentityUser,
        environmentId: "another-environment",
      },
    });

    await expect(signInWithSocialIdentity(input)).rejects.toMatchObject({
      code: "USER_NOT_FOUND",
    });

    expect(mocks.createSession).not.toHaveBeenCalled();
  });
});
