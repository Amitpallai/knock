import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authUserFindFirst: vi.fn(),
  authUserUpdateMany: vi.fn(),
  tokenFindFirst: vi.fn(),
  tokenUpdateMany: vi.fn(),
  tokenCreate: vi.fn(),
  transaction: vi.fn(),
  consumeRateLimit: vi.fn(),
  createMfaChallenge: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    authUser: {
      findFirst: mocks.authUserFindFirst,
      updateMany: mocks.authUserUpdateMany,
    },
    organizationSsoDomain: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    verificationToken: {
      findFirst: mocks.tokenFindFirst,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

vi.mock("../../src/mfa/challenges", () => ({
  createMfaChallenge: mocks.createMfaChallenge,
}));

import {
  requestPasswordlessSignIn,
  verifyPasswordlessSignIn,
} from "../../src/users/passwordless";

const context = {
  environmentId: "env_123",
  environmentName: "Production",
  applicationName: "Example",
  redirectUri: "https://example.com/callback",
  state: "oauth-state",
  codeChallenge: "a".repeat(43),
  scopes: ["profile"],
};

const user = {
  id: "user_123",
  environmentId: "env_123",
  email: "person@example.com",
  normalizedEmail: "person@example.com",
  disabledAt: null,
  mfaCredential: { enabledAt: null },
};

describe("passwordless sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 10,
      remaining: 9,
      retryAfterSeconds: 1,
    });
    mocks.authUserFindFirst.mockResolvedValue(user);
    mocks.authUserUpdateMany.mockResolvedValue({ count: 1 });
    mocks.tokenUpdateMany.mockResolvedValue({ count: 1 });
    mocks.tokenCreate.mockResolvedValue({});
    mocks.transaction.mockImplementation(
      async (callback: (tx: unknown) => unknown) =>
        callback({
          verificationToken: {
            updateMany: mocks.tokenUpdateMany,
            create: mocks.tokenCreate,
          },
          authUser: { updateMany: mocks.authUserUpdateMany },
        }),
    );
    mocks.createMfaChallenge.mockResolvedValue({
      challengeToken: "mfa-token",
      expiresIn: 300,
    });
  });

  it("stores only a hash for a short-lived magic link and binds the OAuth request", async () => {
    const result = await requestPasswordlessSignIn({
      environmentId: "env_123",
      email: " PERSON@example.com ",
      method: "magic_link",
      context,
      ipAddress: "203.0.113.10",
    });

    expect(result?.email).toBe("person@example.com");
    expect(result?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.authUserFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environmentId: "env_123",
          normalizedEmail: "person@example.com",
          disabledAt: null,
        },
      }),
    );
    expect(mocks.tokenCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        environmentId: "env_123",
        userId: "user_123",
        purpose: "MAGIC_LINK",
        context,
        tokenHash: createHash("sha256")
          .update(result?.token ?? "")
          .digest("hex"),
        expiresAt: expect.any(Date),
      }),
    });
    expect(mocks.tokenUpdateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        purpose: { in: ["MAGIC_LINK", "EMAIL_OTP"] },
        consumedAt: null,
      }),
      data: { consumedAt: expect.any(Date) },
    });
  });

  it("does not create a token for an unknown account", async () => {
    mocks.authUserFindFirst.mockResolvedValue(null);

    await expect(
      requestPasswordlessSignIn({
        environmentId: "env_123",
        email: "unknown@example.com",
        method: "email_otp",
        context,
      }),
    ).resolves.toBeNull();

    expect(mocks.tokenCreate).not.toHaveBeenCalled();
  });

  it("consumes a valid email code once and verifies the account email", async () => {
    const token = "012345";
    const record = {
      id: "token_123",
      environmentId: "env_123",
      userId: "user_123",
      context,
      user,
    };
    mocks.tokenFindFirst
      .mockResolvedValueOnce(record)
      .mockResolvedValueOnce(null);

    const input = {
      environmentId: "env_123",
      email: "PERSON@example.com",
      method: "email_otp" as const,
      token,
      ipAddress: "203.0.113.10",
    };

    await expect(verifyPasswordlessSignIn(input)).resolves.toEqual({
      mfaRequired: false,
      userId: "user_123",
      environmentId: "env_123",
      context,
    });
    await expect(verifyPasswordlessSignIn(input)).resolves.toBeNull();

    expect(mocks.tokenFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          purpose: "EMAIL_OTP",
          consumedAt: null,
          expiresAt: { gt: expect.any(Date) },
        }),
      }),
    );
    expect(mocks.authUserUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "user_123",
        environmentId: "env_123",
        disabledAt: null,
        emailVerifiedAt: null,
      },
      data: { emailVerifiedAt: expect.any(Date) },
    });
    expect(mocks.consumeRateLimit).toHaveBeenCalledWith({
      namespace: "passwordless:verify:email",
      identifier: `env_123:${createHash("sha256").update("person@example.com").digest("hex")}`,
      limit: 10,
      windowSeconds: 900,
    });

    expect(mocks.tokenFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          environmentId: "env_123",
        }),
      }),
    );

    expect(mocks.createMfaChallenge).not.toHaveBeenCalled();
  });

  it("blocks email OTP verification when the environment-email limit is exhausted", async () => {
    mocks.consumeRateLimit.mockResolvedValueOnce({
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 900,
    });

    await expect(
      verifyPasswordlessSignIn({
        environmentId: "env_123",
        email: " PERSON@example.com ",
        method: "email_otp",
        token: "123456",
      }),
    ).rejects.toThrow();

    expect(mocks.consumeRateLimit).toHaveBeenCalledWith({
      namespace: "passwordless:verify:email",
      identifier: `env_123:${createHash("sha256").update("person@example.com").digest("hex")}`,
      limit: 10,
      windowSeconds: 900,
    });

    expect(mocks.tokenFindFirst).not.toHaveBeenCalled();
  });

  it("scopes email OTP token lookup to the supplied environment", async () => {
    mocks.tokenFindFirst.mockResolvedValue(null);

    await expect(
      verifyPasswordlessSignIn({
        environmentId: "env_other",
        email: "person@example.com",
        method: "email_otp",
        token: "123456",
      }),
    ).resolves.toBeNull();

    expect(mocks.tokenFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          environmentId: "env_other",
          purpose: "EMAIL_OTP",
        }),
      }),
    );
  });

  it("does not apply the email limiter to magic-link verification", async () => {
    mocks.tokenFindFirst.mockResolvedValue({
      id: "token_123",
      environmentId: "env_123",
      userId: "user_123",
      context,
      user: {
        ...user,
        mfaCredential: { enabledAt: new Date() },
      },
    });

    await verifyPasswordlessSignIn({
      method: "magic_link",
      token: "A".repeat(43),
    });

    expect(mocks.consumeRateLimit).not.toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: "passwordless:verify:email",
      }),
    );
  });
  it("requires MFA after consuming an email sign-in link", async () => {
    mocks.tokenFindFirst.mockResolvedValue({
      id: "token_123",
      environmentId: "env_123",
      userId: "user_123",
      context,
      user: {
        ...user,
        mfaCredential: { enabledAt: new Date() },
      },
    });

    await expect(
      verifyPasswordlessSignIn({
        method: "magic_link",
        token: "A".repeat(43),
      }),
    ).resolves.toMatchObject({
      mfaRequired: true,
      challengeToken: "mfa-token",
      context,
    });

    expect(mocks.createMfaChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: "env_123",
        userId: "user_123",
        context,
      }),
    );
  });
});
