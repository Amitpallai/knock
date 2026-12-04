import { createHash, randomBytes, randomInt } from "node:crypto";
import { prisma } from "database";
import type { Prisma } from "database";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";
import { createMfaChallenge } from "../mfa/challenges";
import { assertSsoNotRequired } from "../organizations/sso-config";

const PASSWORDLESS_TTL_MS = 15 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type PasswordlessMethod = "magic_link" | "email_otp";

export type PasswordlessOAuthContext = {
  environmentId: string;
  environmentName: string;
  applicationName: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes: string[];
};

export class PasswordlessError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "INVALID_TOKEN",
  ) {
    super(message);
    this.name = "PasswordlessError";
  }
}

function hashValue(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function validateMethod(method: string): asserts method is PasswordlessMethod {
  if (method !== "magic_link" && method !== "email_otp") {
    throw new PasswordlessError(
      "A supported passwordless method is required.",
      "INVALID_INPUT",
    );
  }
}

async function enforceLimit(
  namespace: string,
  identifier: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const result = await consumeRateLimit({
    namespace,
    identifier,
    limit,
    windowSeconds,
  });

  if (!result.allowed) {
    throw new RateLimitExceededError(result.limit, result.retryAfterSeconds);
  }
}

export async function requestPasswordlessSignIn(input: {
  environmentId: string;
  email: string;
  method: PasswordlessMethod;
  context: PasswordlessOAuthContext;
  ipAddress?: string;
}) {
  validateMethod(input.method);

  if (
    !input.environmentId ||
    typeof input.email !== "string" ||
    input.email.length > 320 ||
    input.context.environmentId !== input.environmentId
  ) {
    throw new PasswordlessError(
      "A valid email address and authorization request are required.",
      "INVALID_INPUT",
    );
  }

  const email = normalizeEmail(input.email);

  await enforceLimit(
    "passwordless:request:email",
    `${input.environmentId}:${email}`,
    3,
    3600,
  );

  if (input.ipAddress) {
    await enforceLimit("passwordless:request:ip", input.ipAddress, 10, 3600);
  }

  await assertSsoNotRequired({
    environmentId: input.environmentId,
    email,
  });

  const user = await prisma.authUser.findFirst({
    where: {
      environmentId: input.environmentId,
      normalizedEmail: email,
      disabledAt: null,
    },
    select: {
      id: true,
      email: true,
    },
  });

  if (!user?.email) {
    return null;
  }

  const token =
    input.method === "magic_link"
      ? randomBytes(32).toString("base64url")
      : randomInt(0, 1_000_000).toString().padStart(6, "0");
  const purpose = input.method === "magic_link" ? "MAGIC_LINK" : "EMAIL_OTP";
  const now = new Date();
  const context: Prisma.InputJsonValue = {
    environmentId: input.context.environmentId,
    environmentName: input.context.environmentName,
    applicationName: input.context.applicationName,
    redirectUri: input.context.redirectUri,
    state: input.context.state,
    codeChallenge: input.context.codeChallenge,
    scopes: input.context.scopes,
  };

  await prisma.$transaction(async (tx) => {
    await tx.verificationToken.updateMany({
      where: {
        environmentId: input.environmentId,
        userId: user.id,
        purpose: { in: ["MAGIC_LINK", "EMAIL_OTP"] },
        consumedAt: null,
      },
      data: { consumedAt: now },
    });

    await tx.verificationToken.create({
      data: {
        environmentId: input.environmentId,
        userId: user.id,
        tokenHash: hashValue(token),
        purpose,
        context,
        expiresAt: new Date(now.getTime() + PASSWORDLESS_TTL_MS),
      },
    });
  });

  return {
    email: user.email,
    token,
    expiresAt: new Date(now.getTime() + PASSWORDLESS_TTL_MS),
  };
}

export async function verifyPasswordlessSignIn(input: {
  email?: string;
  environmentId?: string;
  method: PasswordlessMethod;
  token: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  validateMethod(input.method);

  if (
    typeof input.token !== "string" ||
    (input.method === "magic_link" && !TOKEN_PATTERN.test(input.token)) ||
    (input.method === "email_otp" &&
      (!/^\d{6}$/.test(input.token) ||
        typeof input.email !== "string" ||
        input.email.length > 320)) ||
    (input.email !== undefined &&
      (typeof input.email !== "string" || input.email.length > 320))
  ) {
    throw new PasswordlessError(
      "The passwordless sign-in token is invalid.",
      "INVALID_TOKEN",
    );
  }

  if (input.method === "email_otp") {
    if (!input.environmentId || !input.email) {
      throw new PasswordlessError(
        "The passwordless sign-in token is invalid.",
        "INVALID_TOKEN",
      );
    }

    await enforceLimit(
      "passwordless:verify:email",
      `${input.environmentId}:${hashValue(normalizeEmail(input.email))}`,
      10,
      900,
    );
  }

  await enforceLimit(
    "passwordless:verify:token",
    hashValue(input.token),
    10,
    900,
  );

  if (input.ipAddress) {
    await enforceLimit("passwordless:verify:ip", input.ipAddress, 30, 900);
  }

  const now = new Date();
  const purpose = input.method === "magic_link" ? "MAGIC_LINK" : "EMAIL_OTP";
  const tokenHash = hashValue(input.token);

  const record = await prisma.verificationToken.findFirst({
    where: {
      tokenHash,
      purpose,
      ...(input.method === "email_otp"
        ? { environmentId: input.environmentId }
        : {}),
      consumedAt: null,
      expiresAt: { gt: now },
    },
    select: {
      id: true,
      environmentId: true,
      userId: true,
      context: true,
      user: {
        select: {
          id: true,
          environmentId: true,
          normalizedEmail: true,
          disabledAt: true,
          mfaCredential: { select: { enabledAt: true } },
        },
      },
    },
  });

  if (
    !record?.userId ||
    !record.user ||
    record.user.disabledAt ||
    (input.email !== undefined &&
      record.user.normalizedEmail !== normalizeEmail(input.email))
  ) {
    return null;
  }

  if (record.user.normalizedEmail) {
    await assertSsoNotRequired({
      environmentId: record.environmentId,
      email: record.user.normalizedEmail,
    });
  }

  const userId = record.userId;
  const user = record.user;

  const consumed = await prisma.$transaction(async (tx) => {
    const updated = await tx.verificationToken.updateMany({
      where: {
        id: record.id,
        environmentId: record.environmentId,
        userId,
        purpose,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });

    if (updated.count !== 1) {
      return null;
    }

    await tx.authUser.updateMany({
      where: {
        id: userId,
        environmentId: record.environmentId,
        disabledAt: null,
        emailVerifiedAt: null,
      },
      data: { emailVerifiedAt: now },
    });

    await tx.verificationToken.updateMany({
      where: {
        environmentId: record.environmentId,
        userId,
        purpose: { in: ["MAGIC_LINK", "EMAIL_OTP"] },
        consumedAt: null,
      },
      data: { consumedAt: now },
    });

    return true;
  });

  if (!consumed) {
    return null;
  }

  if (record.user.mfaCredential?.enabledAt) {
    const challenge = await createMfaChallenge({
      environmentId: record.user.environmentId,
      userId: record.user.id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      context:
        record.context &&
        typeof record.context === "object" &&
        !Array.isArray(record.context)
          ? (record.context as Record<string, unknown>)
          : undefined,
    });

    return {
      mfaRequired: true as const,
      challengeToken: challenge.challengeToken,
      expiresIn: challenge.expiresIn,
      context: record.context,
    };
  }

  return {
    mfaRequired: false as const,
    userId: record.user.id,
    environmentId: record.user.environmentId,
    context: record.context,
  };
}
