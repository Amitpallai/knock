import { randomBytes } from "node:crypto";
import { prisma } from "database";
import {
  hashPassword,
  verifyPassword,
} from "@knock/auth-core";
import { createSession } from "../sessions/create-session";
import { createMfaChallenge } from "../mfa/challenges";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";
import { assertSsoNotRequired } from "../organizations/sso-config";
import { recordAuthenticationAnalyticsEvent } from "../analytics/analytics";
import { isValidUsername } from "./username";
import {
  assertIpAllowed,
  evaluateLoginRisk,
  recordLoginEvent,
  trustDevice,
} from "../security/advanced-security";

export interface SignInInput {
  environmentId: string;
  email?: string;
  identifier?: string;
  password: string;
  ipAddress?: string;
  userAgent?: string;
  mfaContext?: Record<string, unknown>;
}

const INVALID_CREDENTIALS = "Invalid email or password.";

const DUMMY_PASSWORD_HASH = hashPassword(
  randomBytes(32).toString("base64url"),
);

async function performDummyVerification(password: string) {
  const hash = await DUMMY_PASSWORD_HASH;
  await verifyPassword(password, hash);
}

async function enforceSignInLimits(
  environmentId: string,
  identifier: string,
  ipAddress?: string,
): Promise<void> {
  const emailResult = await consumeRateLimit({
    namespace: "sign-in:email",
    identifier: `${environmentId}:${identifier}`,
    limit: 5,
    windowSeconds: 900,
  });

  if (!emailResult.allowed) {
    throw new RateLimitExceededError(
      emailResult.limit,
      emailResult.retryAfterSeconds,
    );
  }

  if (ipAddress) {
    const ipResult = await consumeRateLimit({
      namespace: "sign-in:ip",
      identifier: `${environmentId}:${ipAddress}`,
      limit: 30,
      windowSeconds: 900,
    });

    if (!ipResult.allowed) {
      throw new RateLimitExceededError(
        ipResult.limit,
        ipResult.retryAfterSeconds,
      );
    }
  }
}

async function signInInternal(input: SignInInput) {
  const rawIdentifier = input.identifier ?? input.email;

  if (
    !input.environmentId ||
    (input.identifier !== undefined && input.email !== undefined) ||
    typeof rawIdentifier !== "string" ||
    typeof input.password !== "string" ||
    rawIdentifier.length > 320 ||
    input.password.length === 0 ||
    new TextEncoder().encode(input.password).length > 1024
  ) {
    throw new Error(INVALID_CREDENTIALS);
  }

  const identifier = rawIdentifier.trim().toLowerCase();
  const isEmail = identifier.includes("@");

  if (
    (isEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)) ||
    (!isEmail && !isValidUsername(identifier))
  ) {
    throw new Error(INVALID_CREDENTIALS);
  }

  await enforceSignInLimits(
    input.environmentId,
    identifier,
    input.ipAddress,
  );
  await assertIpAllowed(input.environmentId, input.ipAddress);

  if (isEmail) {
    await assertSsoNotRequired({
      environmentId: input.environmentId,
      email: identifier,
    });
  }

  const user = await prisma.authUser.findFirst({
    where: {
      environmentId: input.environmentId,
      ...(isEmail
        ? { normalizedEmail: identifier }
        : { username: { equals: identifier, mode: "insensitive" as const } }),
      disabledAt: null,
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
      mfaCredential: {
        select: {
          enabledAt: true,
        },
      },
      password: {
        select: {
          passwordHash: true,
        },
      },
    },
  });

  if (!user?.password) {
    await performDummyVerification(input.password);
    throw new Error(INVALID_CREDENTIALS);
  }

  const passwordIsValid = await verifyPassword(
    input.password,
    user.password.passwordHash,
  );

  if (!passwordIsValid) {
    await recordLoginEvent({
      environmentId: input.environmentId,
      userId: user.id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      outcome: "FAILURE",
      riskScore: 60,
      suspicious: true,
      impossibleTravel: false,
      trustedDevice: false,
    });
    throw new Error(INVALID_CREDENTIALS);
  }

  if (!isEmail && user.email) {
    await assertSsoNotRequired({
      environmentId: input.environmentId,
      email: user.email,
    });
  }

  const { password: _password, mfaCredential, ...safeUser } = user;

  const risk = await evaluateLoginRisk({
    environmentId: input.environmentId,
    userId: user.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });
  const requiresAdaptiveMfa =
    risk.policy.adaptiveMfaEnabled &&
    risk.riskScore >= risk.policy.adaptiveMfaRiskThreshold &&
    !risk.trusted;

  await recordLoginEvent({
    environmentId: input.environmentId,
    userId: user.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
    outcome:
      risk.policy.adaptiveMfaEnabled &&
      requiresAdaptiveMfa
        ? "MFA_REQUIRED"
        : "SUCCESS",
    riskScore: risk.riskScore,
    suspicious: risk.suspicious,
    impossibleTravel: risk.impossibleTravel,
    trustedDevice: risk.trusted,
  });

  if (mfaCredential?.enabledAt && (requiresAdaptiveMfa || !risk.policy.adaptiveMfaEnabled)) {
    const challenge = await createMfaChallenge({
      environmentId: input.environmentId,
      userId: user.id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      context: input.mfaContext,
    });

    return {
      mfaRequired: true as const,
      challengeToken: challenge.challengeToken,
      expiresIn: challenge.expiresIn,
    };
  }

  const session = await createSession({
    environmentId: input.environmentId,
    userId: user.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  return {
    mfaRequired: false as const,
    user: safeUser,
    session,
  };
}

async function recordSignInAnalytics(input: {
  environmentId: string;
  outcome: "SUCCESS" | "FAILURE" | "MFA_REQUIRED";
  userId?: string;
  durationMs: number;
}) {
  try {
    await recordAuthenticationAnalyticsEvent({
      ...input,
      eventType: "SIGN_IN",
      source: "PASSWORD",
    });
  } catch (error) {
    console.error("Unable to record sign-in analytics.", error);
  }
}

export async function signIn(input: SignInInput) {
  const startedAt = Date.now();

  try {
    const result = await signInInternal(input);
    if (typeof input.environmentId === "string" && input.environmentId.trim()) {
      await recordSignInAnalytics({
        environmentId: input.environmentId,
        outcome: result.mfaRequired ? "MFA_REQUIRED" : "SUCCESS",
        userId: result.mfaRequired ? undefined : result.user.id,
        durationMs: Date.now() - startedAt,
      });
    }
    return result;
  } catch (error) {
    if (typeof input.environmentId === "string" && input.environmentId.trim()) {
      await recordSignInAnalytics({
        environmentId: input.environmentId,
        outcome: "FAILURE",
        durationMs: Date.now() - startedAt,
      });
    }
    throw error;
  }
}
