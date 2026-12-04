import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    platformUser: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    platformVerificationToken: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  tx: {
    platformVerificationToken: {
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    platformUser: {
      updateMany: vi.fn(),
    },
  },
  consumeRateLimit: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

import {
  requestPlatformEmailVerification,
  verifyPlatformEmail,
} from "../../src/platform/account-verification";

const userId = "platform_user_123";
const rawToken = "T".repeat(43);

function tokenHash(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function setupTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );

  mocks.tx.platformVerificationToken.updateMany.mockResolvedValue({
    count: 1,
  });
  mocks.tx.platformVerificationToken.create.mockResolvedValue({
    id: "platform_token_123",
  });
  mocks.tx.platformUser.updateMany.mockResolvedValue({ count: 1 });
}

describe("platform account verification", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 3,
      remaining: 2,
      retryAfterSeconds: 0,
    });

    setupTransaction();
  });

  describe("verification request", () => {
    it("creates a random token and stores only its SHA-256 hash", async () => {
      mocks.prisma.platformUser.findUnique.mockResolvedValue({
        id: userId,
        email: "owner@example.com",
        emailVerifiedAt: null,
      });

      const result = await requestPlatformEmailVerification(userId);

      expect(result).not.toBeNull();
      expect(result?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(result?.email).toBe("owner@example.com");
      expect(result?.expiresAt).toBeInstanceOf(Date);

      const createCall =
        mocks.tx.platformVerificationToken.create.mock.calls[0]?.[0];

      expect(createCall.data.tokenHash).toBe(tokenHash(result!.token));
      expect(createCall.data.tokenHash).not.toBe(result!.token);

      const expiry = createCall.data.expiresAt.getTime();
      const remaining = expiry - Date.now();

      expect(remaining).toBeGreaterThan(23 * 60 * 60 * 1000);
      expect(remaining).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
    });

    it("invalidates previous outstanding tokens before creating a new one", async () => {
      mocks.prisma.platformUser.findUnique.mockResolvedValue({
        id: userId,
        email: "owner@example.com",
        emailVerifiedAt: null,
      });

      await requestPlatformEmailVerification(userId);

      expect(
        mocks.tx.platformVerificationToken.updateMany,
      ).toHaveBeenCalledWith({
        where: { userId, consumedAt: null },
        data: { consumedAt: expect.any(Date) },
      });
    });

    it("does not create a token for an already verified user", async () => {
      mocks.prisma.platformUser.findUnique.mockResolvedValue({
        id: userId,
        email: "owner@example.com",
        emailVerifiedAt: new Date(),
      });

      await expect(
        requestPlatformEmailVerification(userId),
      ).resolves.toBeNull();

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    });

    it("returns null when the platform user does not exist", async () => {
      mocks.prisma.platformUser.findUnique.mockResolvedValue(null);

      await expect(
        requestPlatformEmailVerification(userId),
      ).resolves.toBeNull();
    });

    it("rejects an empty user ID", async () => {
      await expect(
        requestPlatformEmailVerification(" "),
      ).rejects.toThrow("A valid platform user is required.");

      expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
    });

    it("rejects requests when the rate limit is exceeded", async () => {
      mocks.consumeRateLimit.mockResolvedValue({
        allowed: false,
        limit: 3,
        remaining: 0,
        retryAfterSeconds: 600,
      });

      await expect(
        requestPlatformEmailVerification(userId),
      ).rejects.toThrow("Too many requests. Please try again later.");

      expect(mocks.prisma.platformUser.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("verification completion", () => {
    it("rejects malformed tokens without querying the database", async () => {
      await expect(verifyPlatformEmail("invalid")).resolves.toBe(false);

      expect(
        mocks.prisma.platformVerificationToken.findFirst,
      ).not.toHaveBeenCalled();
    });

    it("returns false when the token is expired, consumed, or unknown", async () => {
      mocks.prisma.platformVerificationToken.findFirst.mockResolvedValue(null);

      await expect(verifyPlatformEmail(rawToken)).resolves.toBe(false);
    });

    it("finds only unconsumed, unexpired tokens for unverified users", async () => {
      mocks.prisma.platformVerificationToken.findFirst.mockResolvedValue(null);

      await verifyPlatformEmail(rawToken);

      expect(
        mocks.prisma.platformVerificationToken.findFirst,
      ).toHaveBeenCalledWith({
        where: {
          tokenHash: tokenHash(rawToken),
          consumedAt: null,
          expiresAt: { gt: expect.any(Date) },
          user: { emailVerifiedAt: null },
        },
        select: { id: true, userId: true },
      });
    });

    it("verifies the user and consumes the token exactly once", async () => {
      mocks.prisma.platformVerificationToken.findFirst.mockResolvedValue({
        id: "platform_token_123",
        userId,
      });

      await expect(verifyPlatformEmail(rawToken)).resolves.toBe(true);

      expect(
        mocks.tx.platformVerificationToken.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          id: "platform_token_123",
          tokenHash: tokenHash(rawToken),
          consumedAt: null,
          expiresAt: { gt: expect.any(Date) },
        },
        data: { consumedAt: expect.any(Date) },
      });

      expect(mocks.tx.platformUser.updateMany).toHaveBeenCalledWith({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: expect.any(Date) },
      });
    });

    it("invalidates other outstanding tokens after successful verification", async () => {
      mocks.prisma.platformVerificationToken.findFirst.mockResolvedValue({
        id: "platform_token_123",
        userId,
      });

      await verifyPlatformEmail(rawToken);

      expect(
        mocks.tx.platformVerificationToken.updateMany,
      ).toHaveBeenLastCalledWith({
        where: {
          userId,
          id: { not: "platform_token_123" },
          consumedAt: null,
        },
        data: { consumedAt: expect.any(Date) },
      });
    });

    it("returns false when another request has already consumed the token", async () => {
      mocks.prisma.platformVerificationToken.findFirst.mockResolvedValue({
        id: "platform_token_123",
        userId,
      });
      mocks.tx.platformVerificationToken.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(verifyPlatformEmail(rawToken)).resolves.toBe(false);

      expect(mocks.tx.platformUser.updateMany).not.toHaveBeenCalled();
    });

    it("returns false when the user was verified concurrently", async () => {
      mocks.prisma.platformVerificationToken.findFirst.mockResolvedValue({
        id: "platform_token_123",
        userId,
      });
      mocks.tx.platformUser.updateMany.mockResolvedValue({ count: 0 });

      await expect(verifyPlatformEmail(rawToken)).resolves.toBe(false);
    });
  });
});