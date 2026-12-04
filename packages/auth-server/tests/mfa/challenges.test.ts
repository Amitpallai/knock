import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    authMfaChallenge: {
      updateMany: vi.fn(),
    },
    authMfaCredential: {
      updateMany: vi.fn(),
    },
    authMfaRecoveryCode: {
      updateMany: vi.fn(),
    },
  };

  return {
    prisma: {
      authUser: {
        findFirst: vi.fn(),
      },
      authMfaChallenge: {
        create: vi.fn(),
        findUnique: vi.fn(),
        updateMany: vi.fn(),
      },
      $transaction: vi.fn(),
    },
    tx,
    consumeRateLimit: vi.fn(),
    decryptTotpSecret: vi.fn(),
    verifyTotp: vi.fn(),
  };
});

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

vi.mock("../../src/mfa/totp", () => ({
  decryptTotpSecret: mocks.decryptTotpSecret,
  verifyTotp: mocks.verifyTotp,
}));

import {
  createMfaChallenge,
  verifyMfaChallenge,
} from "../../src/mfa/challenges";
import { MfaError } from "../../src/mfa/enrollment";

const environmentId = "env_test";
const userId = "user_test";
const challengeToken = "A".repeat(43);
const recoveryCode = "0123456789ABCDEF0123456789ABCDEF";

function makeChallenge(overrides: Record<string, unknown> = {}) {
  return {
    id: "challenge_1",
    userId,
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
    attempts: 0,
    context: {
      environmentId,
      state: "state_test",
    },
    user: {
      id: userId,
      environmentId,
      disabledAt: null,
      mfaCredential: {
        encryptedSecret: "encrypted-secret",
        enabledAt: new Date(),
        lastUsedStep: null,
      },
    },
    ...overrides,
  };
}

describe("MFA challenges", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 10,
      remaining: 9,
      retryAfterSeconds: 1,
    });

    mocks.prisma.authUser.findFirst.mockResolvedValue({
      id: userId,
      mfaCredential: {
        enabledAt: new Date(),
      },
    });

    mocks.prisma.authMfaChallenge.create.mockResolvedValue({});
    mocks.prisma.authMfaChallenge.findUnique.mockResolvedValue(
      makeChallenge(),
    );
    mocks.prisma.authMfaChallenge.updateMany.mockResolvedValue({
      count: 1,
    });

    mocks.decryptTotpSecret.mockReturnValue("TESTSECRET");
    mocks.verifyTotp.mockReturnValue(12345);

    mocks.tx.authMfaChallenge.updateMany.mockResolvedValue({
      count: 1,
    });
    mocks.tx.authMfaCredential.updateMany.mockResolvedValue({
      count: 1,
    });
    mocks.tx.authMfaRecoveryCode.updateMany.mockResolvedValue({
      count: 1,
    });

    mocks.prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
        callback(mocks.tx),
    );
  });

  it("creates a random challenge and stores only its hash", async () => {
    const result = await createMfaChallenge({
      environmentId,
      userId,
      ipAddress: "127.0.0.1",
      userAgent: "Test browser",
      context: { environmentId, state: "state_test" },
    });

    expect(result.challengeToken).toMatch(/^[A-Za-z0-9_-]{40,64}$/);
    expect(result.expiresIn).toBe(300);

    const createCall = mocks.prisma.authMfaChallenge.create.mock.calls[0][0];

    expect(createCall.data.userId).toBe(userId);
    expect(createCall.data.tokenHash).not.toBe(result.challengeToken);
    expect(createCall.data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(createCall.data.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(createCall.data.ipAddress).toBe("127.0.0.1");
    expect(createCall.data.userAgent).toBe("Test browser");
  });

  it("rejects challenge creation when the user is missing or MFA is disabled", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(null);

    await expect(
      createMfaChallenge({ environmentId, userId }),
    ).rejects.toMatchObject({ code: "MFA_NOT_ENABLED" });

    expect(mocks.prisma.authMfaChallenge.create).not.toHaveBeenCalled();
  });

  it("rejects challenge creation when its rate limit is exceeded", async () => {
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 60,
    });

    await expect(
      createMfaChallenge({ environmentId, userId }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    expect(mocks.prisma.authMfaChallenge.create).not.toHaveBeenCalled();
  });

  it("rejects malformed challenge tokens without querying the database", async () => {
    await expect(
      verifyMfaChallenge({
        challengeToken: "invalid",
        code: "123456",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CHALLENGE" });

    expect(mocks.prisma.authMfaChallenge.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", null],
    ["expired", makeChallenge({ expiresAt: new Date(Date.now() - 1_000) })],
    ["consumed", makeChallenge({ consumedAt: new Date() })],
    ["attempt-limited", makeChallenge({ attempts: 5 })],
    ["disabled user", makeChallenge({
      user: {
        ...makeChallenge().user,
        disabledAt: new Date(),
      },
    })],
    ["MFA disabled", makeChallenge({
      user: {
        ...makeChallenge().user,
        mfaCredential: {
          ...makeChallenge().user.mfaCredential,
          enabledAt: null,
        },
      },
    })],
  ])("rejects a %s challenge", async (_label, challenge) => {
    mocks.prisma.authMfaChallenge.findUnique.mockResolvedValue(challenge);

    await expect(
      verifyMfaChallenge({
        challengeToken,
        code: "123456",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CHALLENGE" });

    expect(mocks.prisma.authMfaChallenge.updateMany).not.toHaveBeenCalled();
  });

  it("persists a failed TOTP attempt", async () => {
    mocks.verifyTotp.mockReturnValue(null);

    await expect(
      verifyMfaChallenge({
        challengeToken,
        code: "123456",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CODE" });

    expect(mocks.prisma.authMfaChallenge.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "challenge_1",
          attempts: { lt: 5 },
        }),
        data: { attempts: { increment: 1 } },
      }),
    );

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a TOTP step that has already been used", async () => {
    mocks.prisma.authMfaChallenge.findUnique.mockResolvedValue(
      makeChallenge({
        user: {
          ...makeChallenge().user,
          mfaCredential: {
            ...makeChallenge().user.mfaCredential,
            lastUsedStep: 12345,
          },
        },
      }),
    );

    await expect(
      verifyMfaChallenge({
        challengeToken,
        code: "123456",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CODE" });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("consumes a valid TOTP challenge and records its step atomically", async () => {
    const result = await verifyMfaChallenge({
      challengeToken,
      code: "123456",
    });

    expect(result).toEqual({
      userId,
      environmentId,
      context: {
        environmentId,
        state: "state_test",
      },
    });

    expect(mocks.tx.authMfaChallenge.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "challenge_1",
          consumedAt: null,
        }),
        data: { consumedAt: expect.any(Date) },
      }),
    );

    expect(mocks.tx.authMfaCredential.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId,
          enabledAt: { not: null },
        }),
        data: { lastUsedStep: 12345 },
      }),
    );
  });

  it("rejects a concurrent TOTP replay when the step update loses the race", async () => {
    mocks.tx.authMfaCredential.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      verifyMfaChallenge({
        challengeToken,
        code: "123456",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CODE" });
  });

  it("consumes a valid recovery code once", async () => {
    const result = await verifyMfaChallenge({
      challengeToken,
      code: recoveryCode,
    });

    expect(result.userId).toBe(userId);

    expect(mocks.tx.authMfaRecoveryCode.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          codeHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          usedAt: null,
        },
        data: { usedAt: expect.any(Date) },
      }),
    );

    expect(mocks.verifyTotp).not.toHaveBeenCalled();
  });

  it("rejects an already-used recovery code", async () => {
    mocks.tx.authMfaRecoveryCode.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      verifyMfaChallenge({
        challengeToken,
        code: recoveryCode,
      }),
    ).rejects.toMatchObject({ code: "INVALID_CODE" });
  });

  it("rejects invalid recovery-code formats and counts the attempt", async () => {
    await expect(
      verifyMfaChallenge({
        challengeToken,
        code: "not-a-recovery-code",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CODE" });

    expect(mocks.prisma.authMfaChallenge.updateMany).toHaveBeenCalled();
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects verification when the challenge rate limit is exceeded", async () => {
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 60,
    });

    await expect(
      verifyMfaChallenge({
        challengeToken,
        code: "123456",
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    expect(mocks.prisma.authMfaChallenge.updateMany).not.toHaveBeenCalled();
  });

  it("rejects an attempt when the atomic attempt increment loses the race", async () => {
    mocks.prisma.authMfaChallenge.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      verifyMfaChallenge({
        challengeToken,
        code: "123456",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CHALLENGE" });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });
});
