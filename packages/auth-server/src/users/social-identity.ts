import { prisma } from "database";
import { createSession } from "../sessions/create-session";
import { createMfaChallenge } from "../mfa/challenges";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";
import { assertSsoNotRequired } from "../organizations/sso-config";

export type SocialIdentityProvider = "google" | "github";

export interface SocialIdentityInput {
  environmentId: string;
  provider: SocialIdentityProvider;
  providerUserId: string;
  email: string;
  emailVerified: boolean;
  firstName?: string | null;
  lastName?: string | null;
  imageUrl?: string | null;
  ipAddress?: string;
  userAgent?: string;
  mfaContext?: Record<string, unknown>;
}

export class SocialIdentityError extends Error {
  constructor(
    public readonly code:
      | "INVALID_PROVIDER_PROFILE"
      | "ACCOUNT_LINK_REQUIRED"
      | "IDENTITY_CONFLICT"
      | "USER_DISABLED"
      | "USER_NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "SocialIdentityError";
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

function cleanName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  return cleaned ? cleaned.slice(0, 100) : null;
}

function cleanImageUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;

  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

async function enforceSocialSignInLimits(
  input: SocialIdentityInput,
  normalizedEmail: string,
): Promise<void> {
  const identityLimit = await consumeRateLimit({
    namespace: "social-sign-in:identity",
    identifier: `${input.environmentId}:${input.provider}:${input.providerUserId}`,
    limit: 10,
    windowSeconds: 900,
  });

  if (!identityLimit.allowed) {
    throw new RateLimitExceededError(
      identityLimit.limit,
      identityLimit.retryAfterSeconds,
    );
  }

  const emailLimit = await consumeRateLimit({
    namespace: "social-sign-in:email",
    identifier: `${input.environmentId}:${normalizedEmail}`,
    limit: 10,
    windowSeconds: 900,
  });

  if (!emailLimit.allowed) {
    throw new RateLimitExceededError(
      emailLimit.limit,
      emailLimit.retryAfterSeconds,
    );
  }

  if (input.ipAddress) {
    const ipLimit = await consumeRateLimit({
      namespace: "social-sign-in:ip",
      identifier: `${input.environmentId}:${input.ipAddress}`,
      limit: 30,
      windowSeconds: 900,
    });

    if (!ipLimit.allowed) {
      throw new RateLimitExceededError(
        ipLimit.limit,
        ipLimit.retryAfterSeconds,
      );
    }
  }
}

export async function signInWithSocialIdentity(
  input: SocialIdentityInput,
) {
  if (
    !input.environmentId ||
    (input.provider !== "google" && input.provider !== "github") ||
    typeof input.providerUserId !== "string" ||
    !input.providerUserId.trim() ||
    input.providerUserId.length > 255 ||
    typeof input.email !== "string" ||
    input.email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()) ||
    input.emailVerified !== true
  ) {
    throw new SocialIdentityError(
      "INVALID_PROVIDER_PROFILE",
      "The provider did not return a valid verified email identity.",
    );
  }

  const normalizedEmail = input.email.trim().toLowerCase();

  await enforceSocialSignInLimits(input, normalizedEmail);
  await assertSsoNotRequired({
    environmentId: input.environmentId,
    email: normalizedEmail,
  });

  const identity = await prisma.authIdentity.findUnique({
    where: {
      environmentId_provider_providerUserId: {
        environmentId: input.environmentId,
        provider: input.provider,
        providerUserId: input.providerUserId,
      },
    },
    select: {
      user: {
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
          disabledAt: true,
          mfaCredential: {
            select: {
              enabledAt: true,
            },
          },
        },
      },
    },
  });

  let user: {
    id: string;
    environmentId: string;
    email: string | null;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    imageUrl: string | null;
    emailVerifiedAt: Date | null;
    createdAt: Date;
    disabledAt: Date | null;
    mfaCredential: { enabledAt: Date | null } | null;
  };

  if (identity) {
    user = identity.user;

    if (user.disabledAt) {
      throw new SocialIdentityError(
        "USER_DISABLED",
        "This account is unavailable.",
      );
    }
  } else {
    const existingEmailUser = await prisma.authUser.findFirst({
      where: {
        environmentId: input.environmentId,
        normalizedEmail,
      },
      select: {
        id: true,
      },
    });

    if (existingEmailUser) {
      throw new SocialIdentityError(
        "ACCOUNT_LINK_REQUIRED",
        "An account already uses this email. Sign in to that account and link this provider from account settings.",
      );
    }

    try {
      user = await prisma.$transaction(async (tx) => {
        const createdUser = await tx.authUser.create({
          data: {
            environmentId: input.environmentId,
            email: normalizedEmail,
            normalizedEmail,
            firstName: cleanName(input.firstName),
            lastName: cleanName(input.lastName),
            imageUrl: cleanImageUrl(input.imageUrl),
            emailVerifiedAt: new Date(),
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

        await tx.authIdentity.create({
          data: {
            environmentId: input.environmentId,
            userId: createdUser.id,
            provider: input.provider,
            providerUserId: input.providerUserId,
            providerEmail: normalizedEmail,
          },
        });

        return {
          ...createdUser,
          disabledAt: null,
          mfaCredential: null,
        };
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new SocialIdentityError(
          "IDENTITY_CONFLICT",
          "This provider identity or email is already associated with an account.",
        );
      }
      throw error;
    }
  }

  if (user.environmentId !== input.environmentId) {
    throw new SocialIdentityError(
      "USER_NOT_FOUND",
      "The account could not be found in this environment.",
    );
  }

  const {
    disabledAt: _disabledAt,
    mfaCredential,
    ...safeUser
  } = user;

  if (mfaCredential?.enabledAt) {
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
