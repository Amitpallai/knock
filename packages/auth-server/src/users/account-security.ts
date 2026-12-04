import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";
import { hashPassword } from "@knock/auth-core";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";
import { autoJoinOrganizationForVerifiedEmail } from "../organizations/organization-admin";
import {
  AdvancedSecurityError,
  checkPasswordBreach,
  getSecurityPolicy,
} from "../security/advanced-security";

const EMAIL_VERIFICATION_TTL_SECONDS = 24 * 60 * 60;
const PASSWORD_RESET_TTL_SECONDS = 60 * 60;
const MIN_NEW_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_BYTES = 1024;

type VerificationPurpose = "EMAIL_VERIFICATION" | "PASSWORD_RESET";

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function validateNewPassword(password: string): void {
  if (
    typeof password !== "string" ||
    [...password].length < MIN_NEW_PASSWORD_LENGTH ||
    Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES
  ) {
    throw new Error(
      "Password must be at least 12 characters and no more than 1024 bytes.",
    );
  }
}

async function enforceAccountSecurityLimits(
  namespace: string,
  identifier: string,
  ipAddress?: string,
): Promise<void> {
  const result = await consumeRateLimit({
    namespace: `${namespace}:identifier`,
    identifier,
    limit: 3,
    windowSeconds: 3600,
  });

  if (!result.allowed) {
    throw new RateLimitExceededError(
      result.limit,
      result.retryAfterSeconds,
    );
  }

  if (ipAddress) {
    const ipResult = await consumeRateLimit({
      namespace: `${namespace}:ip`,
      identifier: ipAddress,
      limit: 10,
      windowSeconds: 3600,
    });

    if (!ipResult.allowed) {
      throw new RateLimitExceededError(
        ipResult.limit,
        ipResult.retryAfterSeconds,
      );
    }
  }
}

async function createSingleUseToken(input: {
  environmentId: string;
  userId: string;
  purpose: VerificationPurpose;
  ttlSeconds: number;
}) {
  const token = generateToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + input.ttlSeconds * 1000);

  await prisma.$transaction(async (tx) => {
    await tx.verificationToken.updateMany({
      where: {
        environmentId: input.environmentId,
        userId: input.userId,
        purpose: input.purpose,
        consumedAt: null,
      },
      data: { consumedAt: now },
    });

    await tx.verificationToken.create({
      data: {
        environmentId: input.environmentId,
        userId: input.userId,
        purpose: input.purpose,
        tokenHash: hashToken(token),
        expiresAt,
      },
    });
  });

  return { token, expiresAt };
}

export async function createEmailVerification(input: {
  environmentId: string;
  userId: string;
  ipAddress?: string;
}) {
  if (!input.environmentId || !input.userId) {
    throw new Error("Environment and user IDs are required.");
  }

  await enforceAccountSecurityLimits(
    "email-verification",
    `${input.environmentId}:${input.userId}`,
    input.ipAddress,
  );

  const user = await prisma.authUser.findFirst({
    where: {
      id: input.userId,
      environmentId: input.environmentId,
      disabledAt: null,
    },
    select: {
      id: true,
      email: true,
      emailVerifiedAt: true,
    },
  });

  if (!user || user.emailVerifiedAt) {
    return null;
  }

  const result = await createSingleUseToken({
    environmentId: input.environmentId,
    userId: user.id,
    purpose: "EMAIL_VERIFICATION",
    ttlSeconds: EMAIL_VERIFICATION_TTL_SECONDS,
  });

  return {
    email: user.email,
    token: result.token,
    expiresAt: result.expiresAt,
  };
}

export async function requestEmailVerification(input: {
  environmentId: string;
  email: string;
  ipAddress?: string;
}) {
  if (
    !input.environmentId ||
    typeof input.email !== "string" ||
    input.email.length > 320
  ) {
    throw new Error("A valid email address is required.");
  }

  const email = normalizeEmail(input.email);

  await enforceAccountSecurityLimits(
    "email-verification-resend",
    `${input.environmentId}:${email}`,
    input.ipAddress,
  );

  const user = await prisma.authUser.findFirst({
    where: {
      environmentId: input.environmentId,
      normalizedEmail: email,
      disabledAt: null,
    },
    select: {
      id: true,
      email: true,
      emailVerifiedAt: true,
    },
  });

  if (!user || user.emailVerifiedAt) {
    return null;
  }

  const result = await createSingleUseToken({
    environmentId: input.environmentId,
    userId: user.id,
    purpose: "EMAIL_VERIFICATION",
    ttlSeconds: EMAIL_VERIFICATION_TTL_SECONDS,
  });

  return {
    email: user.email,
    token: result.token,
    expiresAt: result.expiresAt,
  };
}

export async function verifyEmailAddress(input: {
  environmentId: string;
  token: string;
}): Promise<boolean> {
  if (
    !input.environmentId ||
    typeof input.token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.token)
  ) {
    return false;
  }

  const now = new Date();
  const tokenHash = hashToken(input.token);

  return prisma.$transaction(async (tx) => {
    const record = await tx.verificationToken.findFirst({
      where: {
        environmentId: input.environmentId,
        tokenHash,
        purpose: "EMAIL_VERIFICATION",
        consumedAt: null,
        expiresAt: { gt: now },
        userId: { not: null },
      },
      select: { id: true, userId: true },
    });

    if (!record?.userId) {
      return false;
    }

    // Update the account first. If it is disabled or already verified,
    // leave the verification token untouched.
    const updated = await tx.authUser.updateMany({
      where: {
        id: record.userId,
        environmentId: input.environmentId,
        disabledAt: null,
        emailVerifiedAt: null,
      },
      data: { emailVerifiedAt: now },
    });

    if (updated.count !== 1) {
      return false;
    }

    const user = await tx.authUser.findFirst({
      where: {
        id: record.userId,
        environmentId: input.environmentId,
        emailVerifiedAt: now,
      },
      select: { email: true },
    });

    if (user?.email) {
      await autoJoinOrganizationForVerifiedEmail({
        tx,
        environmentId: input.environmentId,
        userId: record.userId,
        email: user.email,
      });
    }

    // Consume the exact token. Throwing rolls back the user update if
    // another request consumed or expired the token concurrently.
    const consumed = await tx.verificationToken.updateMany({
      where: {
        id: record.id,
        environmentId: input.environmentId,
        purpose: "EMAIL_VERIFICATION",
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });

    if (consumed.count !== 1) {
      throw new Error("EMAIL_VERIFICATION_TOKEN_CONSUMPTION_FAILED");
    }

    // Invalidate all other outstanding verification links for this user.
    await tx.verificationToken.updateMany({
      where: {
        environmentId: input.environmentId,
        userId: record.userId,
        purpose: "EMAIL_VERIFICATION",
        consumedAt: null,
        id: { not: record.id },
      },
      data: { consumedAt: now },
    });

    return true;
  }).catch((error: unknown) => {
    if (
      error instanceof Error &&
      error.message === "EMAIL_VERIFICATION_TOKEN_CONSUMPTION_FAILED"
    ) {
      return false;
    }

    throw error;
  });
}
export async function requestPasswordReset(input: {
  environmentId: string;
  email: string;
  ipAddress?: string;
}) {
  if (
    !input.environmentId ||
    typeof input.email !== "string" ||
    input.email.length > 320
  ) {
    throw new Error("A valid email address is required.");
  }

  const email = normalizeEmail(input.email);

  await enforceAccountSecurityLimits(
    "password-reset",
    `${input.environmentId}:${email}`,
    input.ipAddress,
  );

  const user = await prisma.authUser.findFirst({
    where: {
      environmentId: input.environmentId,
      normalizedEmail: email,
      disabledAt: null,
    },
    select: {
      id: true,
      email: true,
      password: { select: { id: true } },
    },
  });

  if (!user?.password) {
    return null;
  }

  const result = await createSingleUseToken({
    environmentId: input.environmentId,
    userId: user.id,
    purpose: "PASSWORD_RESET",
    ttlSeconds: PASSWORD_RESET_TTL_SECONDS,
  });

  return {
    email: user.email,
    token: result.token,
    expiresAt: result.expiresAt,
  };
}

export async function resetPassword(input: {
  environmentId: string;
  token: string;
  newPassword: string;
}): Promise<boolean> {
  if (
    !input.environmentId ||
    typeof input.token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.token)
  ) {
    return false;
  }

  validateNewPassword(input.newPassword);
  const securityPolicy = await getSecurityPolicy(input.environmentId);
  if (
    securityPolicy.passwordBreachProtectionEnabled &&
    await checkPasswordBreach(input.newPassword)
  ) {
    throw new AdvancedSecurityError(
      "This password appears in a known data breach. Choose a different password.",
      "COMPROMISED_PASSWORD",
    );
  }

  const now = new Date();
  const tokenHash = hashToken(input.token);

  // Resolve the token first so completion limits are tied to the
  // account, rather than a unique token hash.
  const candidate = await prisma.verificationToken.findFirst({
    where: {
      environmentId: input.environmentId,
      tokenHash,
      purpose: "PASSWORD_RESET",
      consumedAt: null,
      expiresAt: { gt: now },
      userId: { not: null },
    },
    select: { userId: true },
  });

  if (!candidate?.userId) {
    return false;
  }

  await enforceAccountSecurityLimits(
    "password-reset-completion",
    `${input.environmentId}:${candidate.userId}`,
  );

  const passwordHash = await hashPassword(input.newPassword);

  return prisma.$transaction(async (tx) => {
    const record = await tx.verificationToken.findFirst({
      where: {
        environmentId: input.environmentId,
        tokenHash,
        purpose: "PASSWORD_RESET",
        consumedAt: null,
        expiresAt: { gt: now },
        userId: candidate.userId,
      },
      select: { id: true, userId: true },
    });

    if (!record?.userId) {
      return false;
    }

    // A disabled account must not be recoverable through an old
    // password-reset link.
    const user = await tx.authUser.findFirst({
      where: {
        id: record.userId,
        environmentId: input.environmentId,
        disabledAt: null,
      },
      select: { id: true },
    });

    if (!user) {
      return false;
    }

    const consumed = await tx.verificationToken.updateMany({
      where: {
        id: record.id,
        environmentId: input.environmentId,
        purpose: "PASSWORD_RESET",
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });

    if (consumed.count !== 1) {
      return false;
    }

    const credential = await tx.passwordCredential.updateMany({
      where: { userId: record.userId },
      data: {
        passwordHash,
        changedAt: now,
      },
    });

    if (credential.count !== 1) {
      throw new Error("The password credential could not be updated.");
    }

    // Invalidate every other outstanding reset link.
    await tx.verificationToken.updateMany({
      where: {
        environmentId: input.environmentId,
        userId: record.userId,
        purpose: "PASSWORD_RESET",
        consumedAt: null,
        id: { not: record.id },
      },
      data: { consumedAt: now },
    });

    // Revoke all active sessions.
    await tx.authSession.updateMany({
      where: {
        environmentId: input.environmentId,
        userId: record.userId,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });

    // Revoke refresh tokens, including tokens belonging to sessions
    // that may already have been revoked.
    await tx.authRefreshToken.updateMany({
      where: {
        environmentId: input.environmentId,
        session: { is: { userId: record.userId } },
        revokedAt: null,
      },
      data: { revokedAt: now },
    });

    return true;
  });
}