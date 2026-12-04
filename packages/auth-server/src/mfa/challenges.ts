import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";
import { consumeRateLimit } from "../redis/rate-limit";
import { MfaError } from "./enrollment";
import { decryptTotpSecret, verifyTotp } from "./totp";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_CHALLENGE_ATTEMPTS = 5;

function hashValue(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hashRecoveryCode(code: string): string {
  return hashValue(code.replace(/-/gu, "").toUpperCase());
}

function invalidChallenge(): MfaError {
  return new MfaError(
    "The MFA challenge is invalid, expired, or already used.",
    "INVALID_CHALLENGE",
  );
}

async function enforceChallengeLimit(
  environmentId: string,
  userId: string,
): Promise<void> {
  const result = await consumeRateLimit({
    namespace: "mfa:challenge-verify",
    identifier: `${environmentId}:${userId}`,
    limit: 10,
    windowSeconds: 900,
  });

  if (!result.allowed) {
    throw new MfaError(
      "Too many MFA attempts. Please try again later.",
      "RATE_LIMITED",
    );
  }
}

export async function createMfaChallenge(input: {
  environmentId: string;
  userId: string;
  ipAddress?: string;
  userAgent?: string;
  context?: Record<string, unknown>;
}) {
  const user = await prisma.authUser.findFirst({
    where: {
      id: input.userId,
      environmentId: input.environmentId,
      disabledAt: null,
    },
    select: {
      id: true,
      mfaCredential: {
        select: {
          enabledAt: true,
        },
      },
    },
  });

  if (!user?.mfaCredential?.enabledAt) {
    throw new MfaError(
      "MFA is not enabled for this account.",
      "MFA_NOT_ENABLED",
    );
  }

  const rate = await consumeRateLimit({
    namespace: "mfa:challenge-create",
    identifier: `${input.environmentId}:${input.userId}`,
    limit: 10,
    windowSeconds: 900,
  });

  if (!rate.allowed) {
    throw new MfaError(
      "Too many sign-in attempts. Please try again later.",
      "RATE_LIMITED",
    );
  }

  const token = randomBytes(32).toString("base64url");

  await prisma.authMfaChallenge.create({
    data: {
      userId: input.userId,
      tokenHash: hashValue(token),
      expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      context: input.context
        ? JSON.parse(JSON.stringify(input.context))
        : undefined,
    },
  });

  return {
    challengeToken: token,
    expiresIn: CHALLENGE_TTL_MS / 1000,
  };
}

export async function verifyMfaChallenge(input: {
  challengeToken: string;
  code: string;
}) {
  if (
    typeof input.challengeToken !== "string" ||
    !/^[A-Za-z0-9_-]{40,64}$/u.test(input.challengeToken) ||
    typeof input.code !== "string" ||
    input.code.length > 128
  ) {
    throw invalidChallenge();
  }

  const challenge = await prisma.authMfaChallenge.findUnique({
    where: { tokenHash: hashValue(input.challengeToken) },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      consumedAt: true,
      attempts: true,
      context: true,
      user: {
        select: {
          id: true,
          environmentId: true,
          disabledAt: true,
          mfaCredential: {
            select: {
              encryptedSecret: true,
              enabledAt: true,
              lastUsedStep: true,
            },
          },
        },
      },
    },
  });

  const now = new Date();

  if (
    !challenge ||
    challenge.consumedAt ||
    challenge.expiresAt <= now ||
    challenge.attempts >= MAX_CHALLENGE_ATTEMPTS ||
    challenge.user.disabledAt ||
    !challenge.user.mfaCredential?.enabledAt ||
    !challenge.user.mfaCredential.encryptedSecret
  ) {
    throw invalidChallenge();
  }

  await enforceChallengeLimit(
    challenge.user.environmentId,
    challenge.userId,
  );

  // Persist the attempt before checking the factor. Failed attempts
  // therefore remain counted even when verification is rejected.
  const attempt = await prisma.authMfaChallenge.updateMany({
    where: {
      id: challenge.id,
      consumedAt: null,
      expiresAt: { gt: now },
      attempts: { lt: MAX_CHALLENGE_ATTEMPTS },
    },
    data: {
      attempts: { increment: 1 },
    },
  });

  if (attempt.count !== 1) {
    throw invalidChallenge();
  }

  const normalizedCode = input.code.replace(/-/gu, "").toUpperCase();
  const isTotp = /^\d{6}$/u.test(normalizedCode);

  let matchedStep: number | null = null;
  let recoveryCodeHash: string | null = null;

  if (isTotp) {
    const secret = decryptTotpSecret(
      challenge.user.mfaCredential.encryptedSecret,
    );

    matchedStep = verifyTotp(secret, normalizedCode, Date.now(), 1);

    if (
      matchedStep === null ||
      (
        challenge.user.mfaCredential.lastUsedStep !== null &&
        matchedStep <= challenge.user.mfaCredential.lastUsedStep
      )
    ) {
      throw new MfaError("Invalid verification code.", "INVALID_CODE");
    }
  } else {
    if (!/^[A-F0-9]{32}$/u.test(normalizedCode)) {
      throw new MfaError("Invalid verification code.", "INVALID_CODE");
    }

    recoveryCodeHash = hashRecoveryCode(normalizedCode);
  }

  try {
    await prisma.$transaction(async (tx) => {
      const consumed = await tx.authMfaChallenge.updateMany({
        where: {
          id: challenge.id,
          consumedAt: null,
          expiresAt: { gt: new Date() },
          attempts: { lte: MAX_CHALLENGE_ATTEMPTS },
        },
        data: {
          consumedAt: new Date(),
        },
      });

      if (consumed.count !== 1) {
        throw invalidChallenge();
      }

      if (matchedStep !== null) {
        const updated = await tx.authMfaCredential.updateMany({
          where: {
            userId: challenge.userId,
            enabledAt: { not: null },
            OR: [
              { lastUsedStep: null },
              { lastUsedStep: { lt: matchedStep } },
            ],
          },
          data: {
            lastUsedStep: matchedStep,
          },
        });

        if (updated.count !== 1) {
          throw new MfaError(
            "Invalid verification code.",
            "INVALID_CODE",
          );
        }
      } else if (recoveryCodeHash) {
        const used = await tx.authMfaRecoveryCode.updateMany({
          where: {
            userId: challenge.userId,
            codeHash: recoveryCodeHash,
            usedAt: null,
          },
          data: {
            usedAt: new Date(),
          },
        });

        if (used.count !== 1) {
          throw new MfaError(
            "Invalid verification code.",
            "INVALID_CODE",
          );
        }
      }
    });
  } catch (error) {
    if (error instanceof MfaError) {
      throw error;
    }
    throw error;
  }

  return {
    userId: challenge.userId,
    environmentId: challenge.user.environmentId,
    context: challenge.context,
  };
}
