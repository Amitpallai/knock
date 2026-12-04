import { prisma } from "database";
import { verifyPassword } from "@knock/auth-core";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";

export type LinkedSocialProvider = "google" | "github";

export class SocialAccountLinkingError extends Error {
  constructor(
    public readonly code:
      | "INVALID_INPUT"
      | "USER_NOT_FOUND"
      | "REAUTHENTICATION_REQUIRED"
      | "INVALID_PASSWORD"
      | "IDENTITY_ALREADY_LINKED"
      | "IDENTITY_CONFLICT"
      | "IDENTITY_NOT_FOUND"
      | "LAST_SIGN_IN_METHOD"
      | "RATE_LIMITED",
    message: string,
  ) {
    super(message);
    this.name = "SocialAccountLinkingError";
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

function validateProvider(provider: string): provider is LinkedSocialProvider {
  return provider === "google" || provider === "github";
}

async function verifyAccountPassword(input: {
  environmentId: string;
  userId: string;
  password: string;
  operation: "link" | "unlink";
}) {
  if (
    typeof input.password !== "string" ||
    input.password.length < 1 ||
    Buffer.byteLength(input.password, "utf8") > 1024
  ) {
    throw new SocialAccountLinkingError(
      "INVALID_INPUT",
      "A valid current password is required.",
    );
  }

  const limit = await consumeRateLimit({
    namespace: `social-account:${input.operation}`,
    identifier: `${input.environmentId}:${input.userId}`,
    limit: 5,
    windowSeconds: 900,
  });

  if (!limit.allowed) {
    throw new RateLimitExceededError(
      limit.limit,
      limit.retryAfterSeconds,
    );
  }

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
    },
  });

  if (!user) {
    throw new SocialAccountLinkingError(
      "USER_NOT_FOUND",
      "The account could not be found.",
    );
  }

  if (!user.password) {
    throw new SocialAccountLinkingError(
      "REAUTHENTICATION_REQUIRED",
      "Set a password before managing linked social accounts.",
    );
  }

  const valid = await verifyPassword(
    input.password,
    user.password.passwordHash,
  );

  if (!valid) {
    throw new SocialAccountLinkingError(
      "INVALID_PASSWORD",
      "Password confirmation failed.",
    );
  }


}

export async function verifySocialAccountPassword(input: {
  environmentId: string;
  userId: string;
  password: string;
}) {
  await verifyAccountPassword({
    ...input,
    operation: "link",
  });
}
export async function listLinkedSocialAccounts(input: {
  environmentId: string;
  userId: string;
}) {
  const user = await prisma.authUser.findFirst({
    where: {
      id: input.userId,
      environmentId: input.environmentId,
      disabledAt: null,
    },
    select: { id: true },
  });

  if (!user) {
    throw new SocialAccountLinkingError(
      "USER_NOT_FOUND",
      "The account could not be found.",
    );
  }

  return prisma.authIdentity.findMany({
    where: {
      environmentId: input.environmentId,
      userId: input.userId,
      provider: { in: ["google", "github"] },
    },
    select: {
      id: true,
      provider: true,
      providerEmail: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function linkSocialAccountAfterReauthentication(input: {
  environmentId: string;
  userId: string;
  provider: LinkedSocialProvider;
  providerUserId: string;
  email: string;
  emailVerified: true;
}) {
  if (
    !input.environmentId ||
    !input.userId ||
    !validateProvider(input.provider) ||
    input.emailVerified !== true ||
    typeof input.providerUserId !== "string" ||
    !input.providerUserId.trim() ||
    input.providerUserId.length > 255 ||
    typeof input.email !== "string" ||
    input.email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(input.email.trim())
  ) {
    throw new SocialAccountLinkingError(
      "INVALID_INPUT",
      "The provider returned an invalid or unverified identity.",
    );
  }

  const providerUserId = input.providerUserId.trim();
  const providerEmail = input.email.trim().toLowerCase();

  try {
    await prisma.$transaction(
      async (tx) => {
        const user = await tx.authUser.findFirst({
          where: {
            id: input.userId,
            environmentId: input.environmentId,
            disabledAt: null,
          },
          select: { id: true },
        });

        if (!user) {
          throw new SocialAccountLinkingError(
            "USER_NOT_FOUND",
            "The account could not be found.",
          );
        }

        const existing = await tx.authIdentity.findUnique({
          where: {
            environmentId_provider_providerUserId: {
              environmentId: input.environmentId,
              provider: input.provider,
              providerUserId,
            },
          },
          select: { userId: true },
        });

        if (existing) {
          throw new SocialAccountLinkingError(
            existing.userId === input.userId
              ? "IDENTITY_ALREADY_LINKED"
              : "IDENTITY_CONFLICT",
            existing.userId === input.userId
              ? "This provider is already linked to your account."
              : "This provider identity belongs to another account.",
          );
        }

        await tx.authIdentity.create({
          data: {
            environmentId: input.environmentId,
            userId: input.userId,
            provider: input.provider,
            providerUserId,
            providerEmail,
          },
          select: {
            id: true,
            provider: true,
            providerEmail: true,
            createdAt: true,
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new SocialAccountLinkingError(
        "IDENTITY_CONFLICT",
        "This provider identity is already linked to an account.",
      );
    }

    throw error;
  }

  return {
    provider: input.provider,
    providerEmail,
  };
}

export async function linkSocialAccount(input: {
  environmentId: string;
  userId: string;
  password: string;
  provider: LinkedSocialProvider;
  providerUserId: string;
  email: string;
}) {
  await verifyAccountPassword({
    environmentId: input.environmentId,
    userId: input.userId,
    password: input.password,
    operation: "link",
  });

  return linkSocialAccountAfterReauthentication({
    environmentId: input.environmentId,
    userId: input.userId,
    provider: input.provider,
    providerUserId: input.providerUserId,
    email: input.email,
    emailVerified: true,
  });
}
export async function unlinkSocialAccount(input: {
  environmentId: string;
  userId: string;
  password: string;
  provider: LinkedSocialProvider;
}) {
  if (
    !input.environmentId ||
    !input.userId ||
    !validateProvider(input.provider)
  ) {
    throw new SocialAccountLinkingError(
      "INVALID_INPUT",
      "Invalid social account selection.",
    );
  }

  await verifyAccountPassword({
    environmentId: input.environmentId,
    userId: input.userId,
    password: input.password,
    operation: "unlink",
  });

  await prisma.$transaction(
    async (tx) => {
      const user = await tx.authUser.findFirst({
        where: {
          id: input.userId,
          environmentId: input.environmentId,
          disabledAt: null,
        },
        select: {
          id: true,
          password: { select: { id: true } },
        },
      });

      if (!user) {
        throw new SocialAccountLinkingError(
          "USER_NOT_FOUND",
          "The account could not be found.",
        );
      }

      if (!user.password) {
        throw new SocialAccountLinkingError(
          "LAST_SIGN_IN_METHOD",
          "Add a password before unlinking a social account.",
        );
      }

      const identity = await tx.authIdentity.findFirst({
        where: {
          environmentId: input.environmentId,
          userId: input.userId,
          provider: input.provider,
        },
        select: { id: true },
      });

      if (!identity) {
        throw new SocialAccountLinkingError(
          "IDENTITY_NOT_FOUND",
          "This provider is not linked to your account.",
        );
      }

      const deleted = await tx.authIdentity.deleteMany({
        where: {
          id: identity.id,
          environmentId: input.environmentId,
          userId: input.userId,
        },
      });

      if (deleted.count !== 1) {
        throw new SocialAccountLinkingError(
          "IDENTITY_NOT_FOUND",
          "The provider link could not be removed.",
        );
      }
    },
    { isolationLevel: "Serializable" },
  );

  return { provider: input.provider, unlinked: true };
}
