import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    authMfaCredential: {
      updateMany: vi.fn(),
      findFirst: vi.fn(),
    },
    authMfaRecoveryCode: {
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    authMfaChallenge: {
      updateMany: vi.fn(),
    },
  };

  return {
    prisma: {
      authUser: {
        findFirst: vi.fn(),
      },
      $transaction: vi.fn(),
    },
    tx,
    consumeRateLimit: vi.fn(),
    verifyPassword: vi.fn(),
    decryptTotpSecret: vi.fn(),
    verifyTotp: vi.fn(),
  };
});

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("@knock/auth-core", () => ({
  verifyPassword: mocks.verifyPassword,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

vi.mock("../../src/mfa/totp", () => ({
  decryptTotpSecret: mocks.decryptTotpSecret,
  verifyTotp: mocks.verifyTotp,
}));

import {
  disableMfa,
  regenerateMfaRecoveryCodes,
} from "../../src/mfa/management";

const environmentId = "env_test";
const userId = "user_test";
const password = "Correct-Horse-Battery-42";
const recoveryCode = "0123456789ABCDEF0123456789ABCDEF";

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: userId,
    password: {
      passwordHash: "password-hash",
    },
    mfaCredential: {
      encryptedSecret: "encrypted-secret",
      enabledAt: new Date(),
      lastUsedStep: null,
    },
    ...overrides,
  };
}

const input = {
  environmentId,
  userId,
  password,
  code: "123456",
};

describe("MFA management", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 5,
      remaining: 4,
      retryAfterSeconds: 1,
    });

    mocks.verifyPassword.mockResolvedValue(true);

    mocks.prisma.authUser.findFirst.mockResolvedValue(makeUser());

    mocks.decryptTotpSecret.mockReturnValue(
      "ABCDEFGHIJKLMNOPQRSTUVWX234567",
    );

    mocks.verifyTotp.mockReturnValue(123456);

    mocks.tx.authMfaCredential.updateMany.mockResolvedValue({
      count: 1,
    });

    mocks.tx.authMfaCredential.findFirst.mockResolvedValue({
      id: "credential_1",
    });

    mocks.tx.authMfaRecoveryCode.updateMany.mockResolvedValue({
      count: 1,
    });

    mocks.tx.authMfaRecoveryCode.deleteMany.mockResolvedValue({
      count: 10,
    });

    mocks.tx.authMfaRecoveryCode.createMany.mockResolvedValue({
      count: 10,
    });

    mocks.tx.authMfaChallenge.updateMany.mockResolvedValue({
      count: 2,
    });

    mocks.prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
        callback(mocks.tx),
    );
  });

  it("disables MFA after password and TOTP verification", async () => {
    const result = await disableMfa(input);

    expect(result).toEqual({ disabled: true });

    expect(mocks.verifyPassword).toHaveBeenCalledWith(
      password,
      "password-hash",
    );

    expect(mocks.tx.authMfaCredential.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          userId,
          enabledAt: { not: null },
          OR: [
            { lastUsedStep: null },
            { lastUsedStep: { lt: 123456 } },
          ],
        }),
        data: { lastUsedStep: 123456 },
      }),
    );

    expect(mocks.tx.authMfaCredential.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          userId,
          enabledAt: { not: null },
        },
        data: {
          encryptedSecret: null,
          pendingEncryptedSecret: null,
          pendingExpiresAt: null,
          enabledAt: null,
          lastUsedStep: null,
        },
      }),
    );

    expect(mocks.tx.authMfaRecoveryCode.updateMany).toHaveBeenCalled();
    expect(mocks.tx.authMfaChallenge.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          consumedAt: null,
        },
      }),
    );
  });

  it("rejects a missing user", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(null);

    await expect(disableMfa(input)).rejects.toMatchObject({
      code: "USER_NOT_FOUND",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects accounts without a password credential", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(
      makeUser({ password: null }),
    );

    await expect(disableMfa(input)).rejects.toMatchObject({
      code: "REAUTHENTICATION_REQUIRED",
    });

    expect(mocks.verifyPassword).not.toHaveBeenCalled();
  });

  it("rejects an incorrect password", async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(disableMfa(input)).rejects.toMatchObject({
      code: "INVALID_PASSWORD",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects disabled MFA", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(
      makeUser({
        mfaCredential: {
          encryptedSecret: null,
          enabledAt: null,
          lastUsedStep: null,
        },
      }),
    );

    await expect(disableMfa(input)).rejects.toMatchObject({
      code: "MFA_NOT_ENABLED",
    });
  });

  it("rejects an invalid TOTP code", async () => {
    mocks.verifyTotp.mockReturnValue(null);

    await expect(disableMfa(input)).rejects.toMatchObject({
      code: "INVALID_CODE",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a TOTP step that has already been used", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(
      makeUser({
        mfaCredential: {
          encryptedSecret: "encrypted-secret",
          enabledAt: new Date(),
          lastUsedStep: 123456,
        },
      }),
    );

    await expect(disableMfa(input)).rejects.toMatchObject({
      code: "INVALID_CODE",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects management attempts when rate limited", async () => {
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: false,
      limit: 5,
      remaining: 0,
      retryAfterSeconds: 900,
    });

    await expect(disableMfa(input)).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });

    expect(mocks.prisma.authUser.findFirst).not.toHaveBeenCalled();
  });

  it("consumes a recovery code atomically when disabling MFA", async () => {
    const result = await disableMfa({
      ...input,
      code: recoveryCode,
    });

    expect(result).toEqual({ disabled: true });

    const expectedHash = createHash("sha256")
      .update(recoveryCode, "utf8")
      .digest("hex");

    expect(
      mocks.tx.authMfaRecoveryCode.updateMany,
    ).toHaveBeenCalledWith({
      where: {
        userId,
        codeHash: expectedHash,
        usedAt: null,
      },
      data: {
        usedAt: expect.any(Date),
      },
    });
  });

  it("rejects an already-consumed recovery code", async () => {
    mocks.tx.authMfaRecoveryCode.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      disableMfa({
        ...input,
        code: recoveryCode,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_CODE",
    });

    expect(mocks.tx.authMfaCredential.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a failed atomic TOTP replay check", async () => {
    mocks.tx.authMfaCredential.updateMany.mockResolvedValueOnce({
      count: 0,
    });

    await expect(disableMfa(input)).rejects.toMatchObject({
      code: "INVALID_CODE",
    });

    expect(mocks.tx.authMfaChallenge.updateMany).not.toHaveBeenCalled();
  });

  it("regenerates ten recovery codes and stores only hashes", async () => {
    const result = await regenerateMfaRecoveryCodes(input);

    expect(result.regenerated).toBe(true);
    expect(result.recoveryCodes).toHaveLength(10);

    for (const code of result.recoveryCodes) {
      expect(code).toMatch(/^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/u);
    }

    expect(mocks.tx.authMfaRecoveryCode.deleteMany).toHaveBeenCalledWith({
      where: { userId },
    });

    expect(mocks.tx.authMfaRecoveryCode.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          userId,
          codeHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        }),
      ]),
    });

    const storedRecords =
      mocks.tx.authMfaRecoveryCode.createMany.mock.calls[0][0].data;

    expect(storedRecords).toHaveLength(10);
    expect(storedRecords.some(
      (record: { codeHash: string }) =>
        result.recoveryCodes.includes(record.codeHash),
    )).toBe(false);
  });

  it("does not regenerate codes when MFA is no longer enabled", async () => {
    mocks.tx.authMfaCredential.findFirst.mockResolvedValue(null);

    await expect(
      regenerateMfaRecoveryCodes(input),
    ).rejects.toMatchObject({
      code: "MFA_NOT_ENABLED",
    });

    expect(mocks.tx.authMfaRecoveryCode.createMany).not.toHaveBeenCalled();
  });

  it("rejects malformed management proof", async () => {
    await expect(
      disableMfa({
        ...input,
        code: "not-a-valid-code",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_CODE",
    });
  });
});
