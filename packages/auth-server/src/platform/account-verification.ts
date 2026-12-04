import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";

const TOKEN_TTL_SECONDS = 24 * 60 * 60;

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

async function enforcePlatformVerificationLimit(userId: string) {
  const result = await consumeRateLimit({
    namespace: "platform-email-verification",
    identifier: userId,
    limit: 3,
    windowSeconds: 3600,
  });

  if (!result.allowed) {
    throw new RateLimitExceededError(
      result.limit,
      result.retryAfterSeconds,
    );
  }
}

async function createTokenForUser(userId: string) {
  const user = await prisma.platformUser.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      emailVerifiedAt: true,
    },
  });

  if (!user || user.emailVerifiedAt) {
    return null;
  }

  const token = generateToken();
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + TOKEN_TTL_SECONDS * 1000,
  );

  await prisma.$transaction(async (tx) => {
    await tx.platformVerificationToken.updateMany({
      where: {
        userId: user.id,
        consumedAt: null,
      },
      data: { consumedAt: now },
    });

    await tx.platformVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
      },
    });
  });

  return {
    email: user.email,
    token,
    expiresAt,
  };
}

export async function requestPlatformEmailVerification(userId: string) {
  if (typeof userId !== "string" || !userId.trim()) {
    throw new Error("A valid platform user is required.");
  }

  await enforcePlatformVerificationLimit(userId);
  return createTokenForUser(userId);
}

export async function verifyPlatformEmail(token: string): Promise<boolean> {
  if (
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    return false;
  }

  const now = new Date();
  const tokenHash = hashToken(token);

  const candidate = await prisma.platformVerificationToken.findFirst({
    where: {
      tokenHash,
      consumedAt: null,
      expiresAt: { gt: now },
      user: { emailVerifiedAt: null },
    },
    select: {
      id: true,
      userId: true,
    },
  });

  if (!candidate) {
    return false;
  }

  try {
    await prisma.$transaction(async (tx) => {
      const consumed = await tx.platformVerificationToken.updateMany({
        where: {
          id: candidate.id,
          tokenHash,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });

      if (consumed.count !== 1) {
        throw new Error("PLATFORM_VERIFICATION_TOKEN_CONSUMED");
      }

      const updated = await tx.platformUser.updateMany({
        where: {
          id: candidate.userId,
          emailVerifiedAt: null,
        },
        data: { emailVerifiedAt: now },
      });

      if (updated.count !== 1) {
        throw new Error("PLATFORM_VERIFICATION_USER_UPDATED");
      }

      await tx.platformVerificationToken.updateMany({
        where: {
          userId: candidate.userId,
          id: { not: candidate.id },
          consumedAt: null,
        },
        data: { consumedAt: now },
      });
    });

    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      (
        error.message === "PLATFORM_VERIFICATION_TOKEN_CONSUMED" ||
        error.message === "PLATFORM_VERIFICATION_USER_UPDATED"
      )
    ) {
      return false;
    }

    throw error;
  }
}