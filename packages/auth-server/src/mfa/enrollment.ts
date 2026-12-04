import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";
import { consumeRateLimit } from "../redis/rate-limit";
import {
  buildTotpUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  verifyTotp,
} from "./totp";

const ENROLLMENT_TTL_MS = 10 * 60 * 1000;
const RECOVERY_CODE_COUNT = 10;

export class MfaError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "MfaError";
  }
}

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

async function enforceMfaLimit(
  operation: string,
  environmentId: string,
  userId: string,
  limit: number,
): Promise<void> {
  const result = await consumeRateLimit({
    namespace: `mfa:${operation}`,
    identifier: `${environmentId}:${userId}`,
    limit,
    windowSeconds: 900,
  });

  if (!result.allowed) {
    throw new MfaError(
      "Too many MFA attempts. Please try again later.",
      "RATE_LIMITED",
    );
  }
}

export async function startMfaEnrollment(input: {
  environmentId: string;
  userId: string;
}) {
  await enforceMfaLimit(
    "enrollment",
    input.environmentId,
    input.userId,
    3,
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
      username: true,
    },
  });

  if (!user) {
    throw new MfaError("User not found.", "USER_NOT_FOUND");
  }

  const existing = await prisma.authMfaCredential.findUnique({
    where: { userId: input.userId },
    select: {
      id: true,
      enabledAt: true,
    },
  });

  if (existing?.enabledAt) {
    throw new MfaError(
      "Authenticator MFA is already enabled.",
      "MFA_ALREADY_ENABLED",
    );
  }

  const secret = generateTotpSecret();
  const encryptedSecret = encryptTotpSecret(secret);
  const expiresAt = new Date(Date.now() + ENROLLMENT_TTL_MS);

  if (existing) {
    const updated = await prisma.authMfaCredential.updateMany({
      where: {
        id: existing.id,
        enabledAt: null,
      },
      data: {
        pendingEncryptedSecret: encryptedSecret,
        pendingExpiresAt: expiresAt,
      },
    });

    if (updated.count !== 1) {
      throw new MfaError(
        "MFA enrollment could not be started.",
        "ENROLLMENT_CONFLICT",
      );
    }
  } else {
    await prisma.authMfaCredential.create({
      data: {
        userId: input.userId,
        pendingEncryptedSecret: encryptedSecret,
        pendingExpiresAt: expiresAt,
      },
    });
  }

  const accountName = user.email ?? user.username ?? user.id;

  return {
    secret,
    otpauthUrl: buildTotpUri(secret, accountName),
    expiresAt,
  };
}

export async function confirmMfaEnrollment(input: {
  environmentId: string;
  userId: string;
  code: string;
}) {
  await enforceMfaLimit(
    "enrollment-confirm",
    input.environmentId,
    input.userId,
    10,
  );

  if (!/^\d{6}$/u.test(input.code)) {
    throw new MfaError(
      "Enter a valid six-digit authenticator code.",
      "INVALID_TOTP",
    );
  }

  const user = await prisma.authUser.findFirst({
    where: {
      id: input.userId,
      environmentId: input.environmentId,
      disabledAt: null,
    },
    select: { id: true },
  });

  if (!user) {
    throw new MfaError("User not found.", "USER_NOT_FOUND");
  }

  const credential = await prisma.authMfaCredential.findUnique({
    where: { userId: input.userId },
    select: {
      id: true,
      pendingEncryptedSecret: true,
      pendingExpiresAt: true,
      enabledAt: true,
    },
  });

  if (credential?.enabledAt) {
    throw new MfaError(
      "Authenticator MFA is already enabled.",
      "MFA_ALREADY_ENABLED",
    );
  }

  if (
    !credential?.pendingEncryptedSecret ||
    !credential.pendingExpiresAt ||
    credential.pendingExpiresAt.getTime() <= Date.now()
  ) {
    throw new MfaError(
      "Enrollment has expired. Start again.",
      "ENROLLMENT_EXPIRED",
    );
  }

  const secret = decryptTotpSecret(
    credential.pendingEncryptedSecret,
  );

  const matchedStep = verifyTotp(secret, input.code);

  if (matchedStep === null) {
    throw new MfaError(
      "The authenticator code is invalid.",
      "INVALID_TOTP",
    );
  }

  const recoveryCodes = generateRecoveryCodes();
  const recoveryCodeRecords = recoveryCodes.map((code) => ({
    userId: input.userId,
    codeHash: hashRecoveryCode(code),
  }));

  await prisma.$transaction(async (tx) => {
    const enabled = await tx.authMfaCredential.updateMany({
      where: {
        id: credential.id,
        enabledAt: null,
        pendingExpiresAt: {
          gt: new Date(),
        },
        pendingEncryptedSecret: credential.pendingEncryptedSecret,
      },
      data: {
        encryptedSecret: credential.pendingEncryptedSecret,
        pendingEncryptedSecret: null,
        pendingExpiresAt: null,
        enabledAt: new Date(),
        lastUsedStep: matchedStep,
      },
    });

    if (enabled.count !== 1) {
      throw new MfaError(
        "Enrollment expired or was already completed.",
        "ENROLLMENT_CONFLICT",
      );
    }

    await tx.authMfaRecoveryCode.deleteMany({
      where: { userId: input.userId },
    });

    await tx.authMfaRecoveryCode.createMany({
      data: recoveryCodeRecords,
    });
  });

  return {
    enabled: true,
    recoveryCodes,
  };
}


export async function getMfaStatus(
  environmentId: string,
  userId: string,
) {
  const user = await prisma.authUser.findFirst({
    where: {
      id: userId,
      environmentId,
      disabledAt: null,
    },
    select: { id: true },
  });

  if (!user) {
    throw new MfaError("User not found.", "USER_NOT_FOUND");
  }

  const credential = await prisma.authMfaCredential.findUnique({
    where: { userId },
    select: {
      enabledAt: true,
    },
  });

  const enabled = Boolean(credential?.enabledAt);

  const recoveryCodesRemaining = enabled
    ? await prisma.authMfaRecoveryCode.count({
        where: {
          userId,
          usedAt: null,
        },
      })
    : 0;

  return {
    enabled,
    enabledAt: credential?.enabledAt ?? null,
    recoveryCodesRemaining,
  };
}
