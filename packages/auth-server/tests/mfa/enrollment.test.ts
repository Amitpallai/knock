import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    authMfaCredential: {
      updateMany: vi.fn(),
    },
    authMfaRecoveryCode: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
  };

  return {
    prisma: {
      authUser: {
        findFirst: vi.fn(),
      },
      authMfaCredential: {
        findUnique: vi.fn(),
        updateMany: vi.fn(),
        create: vi.fn(),
      },
      $transaction: vi.fn(),
    },
    tx,
    consumeRateLimit: vi.fn(),
    buildTotpUri: vi.fn(),
    decryptTotpSecret: vi.fn(),
    encryptTotpSecret: vi.fn(),
    generateTotpSecret: vi.fn(),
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
  buildTotpUri: mocks.buildTotpUri,
  decryptTotpSecret: mocks.decryptTotpSecret,
  encryptTotpSecret: mocks.encryptTotpSecret,
  generateTotpSecret: mocks.generateTotpSecret,
  verifyTotp: mocks.verifyTotp,
}));

import {
  confirmMfaEnrollment,
  startMfaEnrollment,
  MfaError,
} from "../../src/mfa/enrollment";

const environmentId = "env_test";
const userId = "user_test";

describe("MFA enrollment", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 3,
      remaining: 2,
      retryAfterSeconds: 1,
    });

    mocks.prisma.authUser.findFirst.mockResolvedValue({
      id: userId,
      email: "user@example.com",
      username: "testuser",
    });

    mocks.prisma.authMfaCredential.findUnique.mockResolvedValue(null);
    mocks.prisma.authMfaCredential.create.mockResolvedValue({});
    mocks.prisma.authMfaCredential.updateMany.mockResolvedValue({
      count: 1,
    });

    mocks.generateTotpSecret.mockReturnValue("ABCDEFGHIJKLMNOPQRSTUVWX234567");
    mocks.encryptTotpSecret.mockReturnValue("encrypted-secret");
    mocks.buildTotpUri.mockReturnValue("otpauth://totp/Knock:test");
    mocks.decryptTotpSecret.mockReturnValue("ABCDEFGHIJKLMNOPQRSTUVWX234567");
    mocks.verifyTotp.mockReturnValue(123456);

    mocks.tx.authMfaCredential.updateMany.mockResolvedValue({
      count: 1,
    });
    mocks.tx.authMfaRecoveryCode.deleteMany.mockResolvedValue({
      count: 0,
    });
    mocks.tx.authMfaRecoveryCode.createMany.mockResolvedValue({
      count: 10,
    });

    mocks.prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
        callback(mocks.tx),
    );
  });

  it("starts enrollment and returns a secret and provisioning URI", async () => {
    const result = await startMfaEnrollment({
      environmentId,
      userId,
    });

    expect(result.secret).toBe("ABCDEFGHIJKLMNOPQRSTUVWX234567");
    expect(result.otpauthUrl).toContain("otpauth://");
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());

    expect(mocks.prisma.authMfaCredential.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        pendingEncryptedSecret: "encrypted-secret",
        pendingExpiresAt: expect.any(Date),
      }),
    });
  });

  it("rejects enrollment for a missing user", async () => {
    mocks.prisma.authUser.findFirst.mockResolvedValue(null);

    await expect(
      startMfaEnrollment({ environmentId, userId }),
    ).rejects.toMatchObject({
      code: "USER_NOT_FOUND",
    });
  });

  it("rejects enrollment when MFA is already enabled", async () => {
    mocks.prisma.authMfaCredential.findUnique.mockResolvedValue({
      id: "credential_1",
      enabledAt: new Date(),
    });

    await expect(
      startMfaEnrollment({ environmentId, userId }),
    ).rejects.toMatchObject({
      code: "MFA_ALREADY_ENABLED",
    });

    expect(mocks.prisma.authMfaCredential.create).not.toHaveBeenCalled();
  });

  it("updates an existing pending credential", async () => {
    mocks.prisma.authMfaCredential.findUnique.mockResolvedValue({
      id: "credential_1",
      enabledAt: null,
    });

    await startMfaEnrollment({ environmentId, userId });

    expect(mocks.prisma.authMfaCredential.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "credential_1",
          enabledAt: null,
        },
      }),
    );
  });

  it("rejects enrollment when rate limited", async () => {
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: false,
      limit: 3,
      remaining: 0,
      retryAfterSeconds: 60,
    });

    await expect(
      startMfaEnrollment({ environmentId, userId }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });

    expect(mocks.prisma.authUser.findFirst).not.toHaveBeenCalled();
  });

  it("enables MFA and returns ten recovery codes after valid confirmation", async () => {
    mocks.prisma.authMfaCredential.findUnique.mockResolvedValue({
      id: "credential_1",
      pendingEncryptedSecret: "pending-encrypted",
      pendingExpiresAt: new Date(Date.now() + 60_000),
      enabledAt: null,
    });

    const result = await confirmMfaEnrollment({
      environmentId,
      userId,
      code: "123456",
    });

    expect(result.enabled).toBe(true);
    expect(result.recoveryCodes).toHaveLength(10);
    expect(result.recoveryCodes[0]).toMatch(
      /^[A-F0-9]{8}(-[A-F0-9]{8}){3}$/u,
    );

    expect(mocks.tx.authMfaCredential.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "credential_1",
          enabledAt: null,
        }),
        data: expect.objectContaining({
          encryptedSecret: "pending-encrypted",
          pendingEncryptedSecret: null,
          pendingExpiresAt: null,
          enabledAt: expect.any(Date),
          lastUsedStep: 123456,
        }),
      }),
    );

    expect(mocks.tx.authMfaRecoveryCode.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          userId,
          codeHash: expect.any(String),
        }),
      ]),
    });
  });

  it("rejects malformed authenticator codes", async () => {
    await expect(
      confirmMfaEnrollment({
        environmentId,
        userId,
        code: "12AB",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_TOTP",
    });

    expect(mocks.prisma.authMfaCredential.findUnique).not.toHaveBeenCalled();
  });

  it("rejects expired enrollment", async () => {
    mocks.prisma.authMfaCredential.findUnique.mockResolvedValue({
      id: "credential_1",
      pendingEncryptedSecret: "pending-encrypted",
      pendingExpiresAt: new Date(Date.now() - 60_000),
      enabledAt: null,
    });

    await expect(
      confirmMfaEnrollment({
        environmentId,
        userId,
        code: "123456",
      }),
    ).rejects.toMatchObject({
      code: "ENROLLMENT_EXPIRED",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an invalid authenticator code", async () => {
    mocks.prisma.authMfaCredential.findUnique.mockResolvedValue({
      id: "credential_1",
      pendingEncryptedSecret: "pending-encrypted",
      pendingExpiresAt: new Date(Date.now() + 60_000),
      enabledAt: null,
    });
    mocks.verifyTotp.mockReturnValue(null);

    await expect(
      confirmMfaEnrollment({
        environmentId,
        userId,
        code: "123456",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_TOTP",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("does not create recovery codes if the conditional enable fails", async () => {
    mocks.prisma.authMfaCredential.findUnique.mockResolvedValue({
      id: "credential_1",
      pendingEncryptedSecret: "pending-encrypted",
      pendingExpiresAt: new Date(Date.now() + 60_000),
      enabledAt: null,
    });
    mocks.tx.authMfaCredential.updateMany.mockResolvedValue({
      count: 0,
    });

    await expect(
      confirmMfaEnrollment({
        environmentId,
        userId,
        code: "123456",
      }),
    ).rejects.toMatchObject({
      code: "ENROLLMENT_CONFLICT",
    });

    expect(mocks.tx.authMfaRecoveryCode.createMany).not.toHaveBeenCalled();
  });

  it("rejects confirmation when MFA is already enabled", async () => {
    mocks.prisma.authMfaCredential.findUnique.mockResolvedValue({
      id: "credential_1",
      enabledAt: new Date(),
      pendingEncryptedSecret: null,
      pendingExpiresAt: null,
    });

    await expect(
      confirmMfaEnrollment({
        environmentId,
        userId,
        code: "123456",
      }),
    ).rejects.toMatchObject({
      code: "MFA_ALREADY_ENABLED",
    });
  });
});
