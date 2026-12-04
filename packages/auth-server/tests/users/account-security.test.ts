import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    environment: {
      findUnique: vi.fn(),
    },
    authUser: {
      findFirst: vi.fn(),
    },
    verificationToken: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  tx: {
    authUser: {
      updateMany: vi.fn(),
      findFirst: vi.fn(),
    },
    verificationToken: {
      findFirst: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    passwordCredential: {
      updateMany: vi.fn(),
    },
    authSession: {
      updateMany: vi.fn(),
    },
    authRefreshToken: {
      updateMany: vi.fn(),
    },
  },
  consumeRateLimit: vi.fn(),
  hashPassword: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

vi.mock("@knock/auth-core", () => ({
  hashPassword: mocks.hashPassword,
}));

import {
  createEmailVerification,
  requestEmailVerification,
  requestPasswordReset,
  resetPassword,
  validateNewPassword,
  verifyEmailAddress,
} from "../../src/users/account-security";

const environmentId = "env_test_123";
const userId = "user_test_123";
const rawToken = "R".repeat(43);
const password = "StrongPassword123!";

function tokenHash(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function setupTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );

  mocks.tx.verificationToken.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.verificationToken.create.mockResolvedValue({ id: "token_123" });
  mocks.tx.authUser.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.passwordCredential.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.authSession.updateMany.mockResolvedValue({ count: 2 });
  mocks.tx.authRefreshToken.updateMany.mockResolvedValue({ count: 3 });
}

describe("account security", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 3,
      remaining: 2,
      retryAfterSeconds: 0,
    });

    mocks.hashPassword.mockResolvedValue("hashed-new-password");

    setupTransaction();
    mocks.prisma.environment.findUnique.mockResolvedValue({
      passwordBreachProtectionEnabled: false,
      bruteForceProtectionEnabled: true,
      suspiciousLoginProtectionEnabled: true,
      loginNotificationsEnabled: false,
      trustedDevicesEnabled: false,
      impossibleTravelEnabled: false,
      ipReputationProtectionEnabled: false,
      botProtectionEnabled: false,
      adaptiveMfaEnabled: false,
      adaptiveMfaRiskThreshold: 70,
      requireHardwareSecurityKey: false,
      webauthnResidentKeyPolicy: "required",
      webauthnUserVerificationPolicy: "required",
    });
  });

  describe("password policy", () => {
    it("accepts a password with at least 12 characters", () => {
      expect(() => validateNewPassword(password)).not.toThrow();
    });

    it("rejects passwords shorter than 12 characters", () => {
      expect(() => validateNewPassword("Short123!")).toThrow(
        "Password must be at least 12 characters",
      );
    });

    it("counts Unicode code points rather than UTF-16 code units", () => {
      expect(() => validateNewPassword("😀".repeat(12))).not.toThrow();
    });

    it("rejects passwords exceeding 1024 UTF-8 bytes", () => {
      expect(() => validateNewPassword("é".repeat(513))).toThrow(
        "Password must be at least 12 characters",
      );
    });
  });

  describe("email verification creation", () => {
    it("creates a random single-use verification token", async () => {
      mocks.prisma.authUser.findFirst.mockResolvedValue({
        id: userId,
        email: "user@example.com",
        emailVerifiedAt: null,
      });

      const result = await createEmailVerification({
        environmentId,
        userId,
      });

      expect(result).not.toBeNull();
      expect(result?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(result?.email).toBe("user@example.com");

      expect(mocks.tx.verificationToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          environmentId,
          userId,
          purpose: "EMAIL_VERIFICATION",
          tokenHash: tokenHash(result!.token),
          expiresAt: expect.any(Date),
        }),
      });
    });

    it("does not create a token for an already verified user", async () => {
      mocks.prisma.authUser.findFirst.mockResolvedValue({
        id: userId,
        email: "user@example.com",
        emailVerifiedAt: new Date(),
      });

      await expect(
        createEmailVerification({ environmentId, userId }),
      ).resolves.toBeNull();

      expect(mocks.tx.verificationToken.create).not.toHaveBeenCalled();
    });

    it("normalizes email when resending verification", async () => {
      mocks.prisma.authUser.findFirst.mockResolvedValue({
        id: userId,
        email: "user@example.com",
        emailVerifiedAt: null,
      });

      const result = await requestEmailVerification({
        environmentId,
        email: "  USER@EXAMPLE.COM  ",
      });

      expect(result?.email).toBe("user@example.com");

      expect(mocks.prisma.authUser.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            normalizedEmail: "user@example.com",
          }),
        }),
      );
    });
  });

  describe("email verification completion", () => {
    it("verifies an email and consumes its token", async () => {
      mocks.tx.verificationToken.findFirst.mockResolvedValue({
        id: "verification_123",
        userId,
      });

      const result = await verifyEmailAddress({
        environmentId,
        token: rawToken,
      });

      expect(result).toBe(true);

      expect(mocks.tx.authUser.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: userId,
            environmentId,
            disabledAt: null,
            emailVerifiedAt: null,
          }),
          data: { emailVerifiedAt: expect.any(Date) },
        }),
      );

      expect(mocks.tx.verificationToken.updateMany).toHaveBeenCalledTimes(2);
    });

    it("rejects malformed verification tokens", async () => {
      await expect(
        verifyEmailAddress({
          environmentId,
          token: "invalid",
        }),
      ).resolves.toBe(false);

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    });

    it("returns false when the verification token does not exist", async () => {
      mocks.tx.verificationToken.findFirst.mockResolvedValue(null);

      await expect(
        verifyEmailAddress({
          environmentId,
          token: rawToken,
        }),
      ).resolves.toBe(false);

      expect(mocks.tx.authUser.updateMany).not.toHaveBeenCalled();
    });
  });

  describe("password reset", () => {
    it("returns null for an account without a password credential", async () => {
      mocks.prisma.authUser.findFirst.mockResolvedValue({
        id: userId,
        email: "user@example.com",
        password: null,
      });

      await expect(
        requestPasswordReset({
          environmentId,
          email: "USER@example.com",
        }),
      ).resolves.toBeNull();

      expect(mocks.tx.verificationToken.create).not.toHaveBeenCalled();
    });

    it("resets the password and revokes all sessions and refresh tokens", async () => {
      mocks.prisma.verificationToken.findFirst.mockResolvedValue({
        userId,
      });

      mocks.tx.verificationToken.findFirst.mockResolvedValue({
        id: "reset_token_123",
        userId,
      });

      mocks.tx.authUser.findFirst.mockResolvedValue({
        id: userId,
      });

      const result = await resetPassword({
        environmentId,
        token: rawToken,
        newPassword: password,
      });

      expect(result).toBe(true);

      expect(mocks.hashPassword).toHaveBeenCalledWith(password);

      expect(mocks.tx.passwordCredential.updateMany).toHaveBeenCalledWith({
        where: { userId },
        data: {
          passwordHash: "hashed-new-password",
          changedAt: expect.any(Date),
        },
      });

      expect(mocks.tx.authSession.updateMany).toHaveBeenCalledWith({
        where: {
          environmentId,
          userId,
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
      });

      expect(mocks.tx.authRefreshToken.updateMany).toHaveBeenCalledWith({
        where: {
          environmentId,
          session: { is: { userId } },
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it("rejects malformed reset tokens", async () => {
      await expect(
        resetPassword({
          environmentId,
          token: "invalid",
          newPassword: password,
        }),
      ).resolves.toBe(false);

      expect(mocks.hashPassword).not.toHaveBeenCalled();
      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    });

    it("rejects a weak new password", async () => {
      await expect(
        resetPassword({
          environmentId,
          token: rawToken,
          newPassword: "weak",
        }),
      ).rejects.toThrow("Password must be at least 12 characters");

      expect(mocks.hashPassword).not.toHaveBeenCalled();
    });

    it("does not reset a disabled account", async () => {
      mocks.prisma.verificationToken.findFirst.mockResolvedValue({
        userId,
      });

      mocks.tx.verificationToken.findFirst.mockResolvedValue({
        id: "reset_token_123",
        userId,
      });

      mocks.tx.authUser.findFirst.mockResolvedValue(null);

      await expect(
        resetPassword({
          environmentId,
          token: rawToken,
          newPassword: password,
        }),
      ).resolves.toBe(false);

      expect(mocks.tx.passwordCredential.updateMany).not.toHaveBeenCalled();
      expect(mocks.tx.authSession.updateMany).not.toHaveBeenCalled();
      expect(mocks.tx.authRefreshToken.updateMany).not.toHaveBeenCalled();
    });
  });
  describe("security edge cases", () => {
    it("rejects verification requests when the rate limit is exceeded", async () => {
      mocks.consumeRateLimit.mockResolvedValue({
        allowed: false,
        limit: 3,
        remaining: 0,
        retryAfterSeconds: 600,
      });

      await expect(
        createEmailVerification({ environmentId, userId }),
      ).rejects.toThrow();

      expect(mocks.prisma.authUser.findFirst).not.toHaveBeenCalled();
    });

    it("rejects expired or already-consumed verification tokens", async () => {
      mocks.tx.verificationToken.findFirst.mockResolvedValue(null);

      await expect(
        verifyEmailAddress({ environmentId, token: rawToken }),
      ).resolves.toBe(false);

      expect(mocks.tx.authUser.updateMany).not.toHaveBeenCalled();
    });

    it("does not verify an account if the conditional user update fails", async () => {
      mocks.tx.verificationToken.findFirst.mockResolvedValue({
        id: "verification_123",
        userId,
      });
      mocks.tx.authUser.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        verifyEmailAddress({ environmentId, token: rawToken }),
      ).resolves.toBe(false);

      expect(mocks.tx.verificationToken.updateMany).not.toHaveBeenCalled();
    });

    it("rejects reset requests for unknown or expired tokens", async () => {
      mocks.prisma.verificationToken.findFirst.mockResolvedValue(null);

      await expect(
        resetPassword({
          environmentId,
          token: rawToken,
          newPassword: password,
        }),
      ).resolves.toBe(false);

      expect(mocks.hashPassword).not.toHaveBeenCalled();
    });

    it("rejects a reset token consumed by another request", async () => {
      mocks.prisma.verificationToken.findFirst.mockResolvedValue({
        userId,
      });
      mocks.tx.verificationToken.findFirst.mockResolvedValue({
        id: "reset_token_123",
        userId,
      });
      mocks.tx.authUser.findFirst.mockResolvedValue({ id: userId });
      mocks.tx.verificationToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        resetPassword({
          environmentId,
          token: rawToken,
          newPassword: password,
        }),
      ).resolves.toBe(false);

      expect(mocks.tx.passwordCredential.updateMany).not.toHaveBeenCalled();
      expect(mocks.tx.authSession.updateMany).not.toHaveBeenCalled();
    });

    it("does not revoke sessions if the password credential update fails", async () => {
      mocks.prisma.verificationToken.findFirst.mockResolvedValue({
        userId,
      });
      mocks.tx.verificationToken.findFirst.mockResolvedValue({
        id: "reset_token_123",
        userId,
      });
      mocks.tx.authUser.findFirst.mockResolvedValue({ id: userId });
      mocks.tx.passwordCredential.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        resetPassword({
          environmentId,
          token: rawToken,
          newPassword: password,
        }),
      ).rejects.toThrow("The password credential could not be updated.");

      expect(mocks.tx.authSession.updateMany).not.toHaveBeenCalled();
      expect(mocks.tx.authRefreshToken.updateMany).not.toHaveBeenCalled();
    });
  });
});
