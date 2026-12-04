import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";
import { verifyPassword } from "@knock/auth-core";
import { consumeRateLimit } from "../redis/rate-limit";
import { MfaError } from "./enrollment";
import { decryptTotpSecret, verifyTotp } from "./totp";

const RECOVERY_CODE_COUNT = 10;

function hashRecoveryCode(code: string): string {
  return createHash("sha256")
    .update(code.replace(/-/gu, "").toUpperCase(), "utf8")
    .digest("hex");
}

function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = randomBytes(16).toString("hex").toUpperCase();

    return [
      raw.slice(0, 8),
      raw.slice(8, 16),
      raw.slice(16, 24),
      raw.slice(24, 32),
    ].join("-");
  });
}

async function enforceManagementLimit(
  operation: string,
  environmentId: string,
  userId: string,
): Promise<void> {
  const result = await consumeRateLimit({
    namespace: `mfa:${operation}`,
    identifier: `${environmentId}:${userId}`,
    limit: 5,
    windowSeconds: 900,
  });

  if (!result.allowed) {
    throw new MfaError(
      "Too many MFA management attempts. Please try again later.",
      "RATE_LIMITED",
    );
  }
}

type ManagementInput = {
  environmentId: string;
  userId: string;
  password: string;
  code: string;
};

type VerifiedFactor = {
  matchedStep: number | null;
  recoveryCodeHash: string | null;
};

async function verifyManagementProof(
  input: ManagementInput,
  operation: string,
): Promise<VerifiedFactor> {
  if (
    typeof input.password !== "string" ||
    input.password.length === 0 ||
    new TextEncoder().encode(input.password).length > 1024 ||
    typeof input.code !== "string" ||
    input.code.length > 128
  ) {
    throw new MfaError(
      "Password or verification code is invalid.",
      "INVALID_PROOF",
    );
  }

  await enforceManagementLimit(
    operation,
    input.environmentId,
    input.userId,
  );

  const user = await prisma.authUser.findFirst({
    where: {
      id: input.userId,
      environmentId: input.environmentId,
      disabledAt: null,
    },
    select: {
      id: true,
      password: {
        select: {
          passwordHash: true,
        },
      },
      mfaCredential: {
        select: {
          encryptedSecret: true,
          enabledAt: true,
          lastUsedStep: true,
        },
      },
    },
  });

  if (!user) {
    throw new MfaError("User not found.", "USER_NOT_FOUND");
  }

  if (!user.password) {
    throw new MfaError(
      "This account requires a supported password re-authentication method.",
      "REAUTHENTICATION_REQUIRED",
    );
  }

  const validPassword = await verifyPassword(
    input.password,
    user.password.passwordHash,
  );

  if (!validPassword) {
    throw new MfaError(
      "Password confirmation failed.",
      "INVALID_PASSWORD",
    );
  }

  const credential = user.mfaCredential;

  if (!credential?.enabledAt || !credential.encryptedSecret) {
    throw new MfaError(
      "Authenticator MFA is not enabled.",
      "MFA_NOT_ENABLED",
    );
  }

  const normalizedCode = input.code.replace(/-/gu, "").toUpperCase();

  if (/^\d{6}$/u.test(normalizedCode)) {
    const secret = decryptTotpSecret(credential.encryptedSecret);
    const matchedStep = verifyTotp(secret, normalizedCode, Date.now(), 1);

    if (
      matchedStep === null ||
      (
        credential.lastUsedStep !== null &&
        matchedStep <= credential.lastUsedStep
      )
    ) {
      throw new MfaError(
        "The verification code is invalid or has already been used.",
        "INVALID_CODE",
      );
    }

    return {
      matchedStep,
      recoveryCodeHash: null,
    };
  }

  if (!/^[A-F0-9]{32}$/u.test(normalizedCode)) {
    throw new MfaError(
      "Enter a valid authenticator or recovery code.",
      "INVALID_CODE",
    );
  }

  return {
    matchedStep: null,
    recoveryCodeHash: hashRecoveryCode(normalizedCode),
  };
}

/**
 * Atomically consumes the supplied second factor and performs the
 * requested MFA management operation in the same transaction.
 */
async function consumeManagementFactor(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  input: ManagementInput,
  factor: VerifiedFactor,
): Promise<void> {
  if (factor.matchedStep !== null) {
    const updated = await tx.authMfaCredential.updateMany({
      where: {
        userId: input.userId,
        enabledAt: { not: null },
        OR: [
          { lastUsedStep: null },
          { lastUsedStep: { lt: factor.matchedStep } },
        ],
      },
      data: {
        lastUsedStep: factor.matchedStep,
      },
    });

    if (updated.count !== 1) {
      throw new MfaError(
        "The verification code has already been used.",
        "INVALID_CODE",
      );
    }

    return;
  }

  if (factor.recoveryCodeHash) {
    const consumed = await tx.authMfaRecoveryCode.updateMany({
      where: {
        userId: input.userId,
        codeHash: factor.recoveryCodeHash,
        usedAt: null,
      },
      data: {
        usedAt: new Date(),
      },
    });

    if (consumed.count !== 1) {
      throw new MfaError(
        "The recovery code is invalid or has already been used.",
        "INVALID_CODE",
      );
    }

    return;
  }

  throw new MfaError("Invalid verification code.", "INVALID_CODE");
}

export async function disableMfa(input: ManagementInput) {
  const factor = await verifyManagementProof(input, "disable");

  await prisma.$transaction(async (tx) => {
    await consumeManagementFactor(tx, input, factor);

    const disabled = await tx.authMfaCredential.updateMany({
      where: {
        userId: input.userId,
        enabledAt: { not: null },
      },
      data: {
        encryptedSecret: null,
        pendingEncryptedSecret: null,
        pendingExpiresAt: null,
        enabledAt: null,
        lastUsedStep: null,
      },
    });

    if (disabled.count !== 1) {
      throw new MfaError(
        "MFA could not be disabled. Please try again.",
        "MFA_UPDATE_CONFLICT",
      );
    }

    await tx.authMfaRecoveryCode.updateMany({
      where: {
        userId: input.userId,
        usedAt: null,
      },
      data: {
        usedAt: new Date(),
      },
    });

    await tx.authMfaChallenge.updateMany({
      where: {
        userId: input.userId,
        consumedAt: null,
      },
      data: {
        consumedAt: new Date(),
      },
    });
  });

  return { disabled: true };
}

export async function regenerateMfaRecoveryCodes(input: ManagementInput) {
  const factor = await verifyManagementProof(input, "recovery-regenerate");
  const recoveryCodes = generateRecoveryCodes();

  const records = recoveryCodes.map((code) => ({
    userId: input.userId,
    codeHash: hashRecoveryCode(code),
  }));

  await prisma.$transaction(async (tx) => {
    await consumeManagementFactor(tx, input, factor);

    const credential = await tx.authMfaCredential.findFirst({
      where: {
        userId: input.userId,
        enabledAt: { not: null },
        encryptedSecret: { not: null },
      },
      select: { id: true },
    });

    if (!credential) {
      throw new MfaError(
        "Authenticator MFA is not enabled.",
        "MFA_NOT_ENABLED",
      );
    }

    await tx.authMfaRecoveryCode.deleteMany({
      where: { userId: input.userId },
    });

    await tx.authMfaRecoveryCode.createMany({
      data: records,
    });
  });

  return {
    regenerated: true,
    recoveryCodes,
  };
}
