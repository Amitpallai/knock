import { prisma } from "database";
import { hashPassword } from "@knock/auth-core";
import { createSession } from "../sessions/create-session";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";
import { validateNewPassword } from "./account-security";
import { isValidUsername, normalizeUsername } from "./username";
import { recordAuthenticationAnalyticsEvent } from "../analytics/analytics";
import {
  AdvancedSecurityError,
  assertIpAllowed,
  checkPasswordBreach,
  getSecurityPolicy,
} from "../security/advanced-security";

export interface RegisterUserInput {
  environmentId: string;
  email: string;
  password: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  ipAddress?: string;
  userAgent?: string;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

async function enforceRegistrationLimits(
  environmentId: string,
  email: string,
  ipAddress?: string,
): Promise<void> {
  const emailResult = await consumeRateLimit({
    namespace: "sign-up:email",
    identifier: `${environmentId}:${email}`,
    limit: 3,
    windowSeconds: 3600,
  });

  if (!emailResult.allowed) {
    throw new RateLimitExceededError(
      emailResult.limit,
      emailResult.retryAfterSeconds,
    );
  }

  if (ipAddress) {
    const ipResult = await consumeRateLimit({
      namespace: "sign-up:ip",
      identifier: `${environmentId}:${ipAddress}`,
      limit: 5,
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

async function registerUserInternal(input: RegisterUserInput) {
  if (!input.environmentId) {
    throw new Error("Environment ID is required.");
  }

  if (typeof input.email !== "string") {
    throw new Error("A valid email address is required.");
  }

  const email = normalizeEmail(input.email);

  if (!isValidEmail(email) || email.length > 320) {
    throw new Error("A valid email address is required.");
  }

  if (typeof input.password !== "string") {
    throw new Error("Password is required.");
  }

  const username =
    input.username === undefined ? undefined : normalizeUsername(input.username);

  if (
    username &&
    (username.length > 30 || !isValidUsername(username))
  ) {
    throw new Error(
      "Username must be 3-30 characters and contain only letters, numbers, underscores, or hyphens.",
    );
  }

  validateNewPassword(input.password);
  await assertIpAllowed(input.environmentId, input.ipAddress);
  const securityPolicy = await getSecurityPolicy(input.environmentId);
  if (
    securityPolicy.passwordBreachProtectionEnabled &&
    await checkPasswordBreach(input.password)
  ) {
    throw new AdvancedSecurityError(
      "This password appears in a known data breach. Choose a different password.",
      "COMPROMISED_PASSWORD",
    );
  }

  await enforceRegistrationLimits(
    input.environmentId,
    email,
    input.ipAddress,
  );

  const passwordHash = await hashPassword(input.password);

  let user;

  try {
    user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.authUser.create({
        data: {
          environmentId: input.environmentId,
          email,
          normalizedEmail: email,
          ...(username ? { username } : {}),
          firstName: input.firstName?.trim() || null,
          lastName: input.lastName?.trim() || null,
        },
        select: {
          id: true,
          environmentId: true,
          email: true,
          username: true,
          firstName: true,
          lastName: true,
          imageUrl: true,
          emailVerifiedAt: true,
          createdAt: true,
        },
      });

      await tx.passwordCredential.create({
        data: {
          userId: createdUser.id,
          passwordHash,
        },
      });

      return createdUser;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new Error("An account with this email or username already exists.");
    }

    throw error;
  }

  const session = await createSession({
    environmentId: input.environmentId,
    userId: user.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  return {
    user,
    session,
  };
}

async function recordSignUpAnalytics(input: {
  environmentId: string;
  outcome: "SUCCESS" | "FAILURE";
  userId?: string;
  durationMs: number;
}) {
  try {
    await recordAuthenticationAnalyticsEvent({
      ...input,
      eventType: "SIGN_UP",
      source: "PASSWORD",
    });
  } catch (error) {
    console.error("Unable to record sign-up analytics.", error);
  }
}

export async function registerUser(input: RegisterUserInput) {
  const startedAt = Date.now();

  try {
    const result = await registerUserInternal(input);
    if (typeof input.environmentId === "string" && input.environmentId.trim()) {
      await recordSignUpAnalytics({
        environmentId: input.environmentId,
        outcome: "SUCCESS",
        userId: result.user.id,
        durationMs: Date.now() - startedAt,
      });
    }
    return result;
  } catch (error) {
    if (typeof input.environmentId === "string" && input.environmentId.trim()) {
      await recordSignUpAnalytics({
        environmentId: input.environmentId,
        outcome: "FAILURE",
        durationMs: Date.now() - startedAt,
      });
    }
    throw error;
  }
}
