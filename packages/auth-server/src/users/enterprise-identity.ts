import { prisma } from "database";
import { createMfaChallenge } from "../mfa/challenges";
import { createSession } from "../sessions/create-session";

type Protocol = "OIDC" | "SAML";

export class EnterpriseIdentityError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_PROFILE"
      | "CONFIGURATION_UNAVAILABLE"
      | "PROVISIONING_DISABLED"
      | "USER_DISABLED"
      | "MEMBERSHIP_REQUIRED"
      | "IDENTITY_CONFLICT",
  ) {
    super(message);
    this.name = "EnterpriseIdentityError";
  }
}

function cleanName(value: string | null | undefined) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  return cleaned ? cleaned.slice(0, 100) : null;
}

function isUniqueConstraintError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export async function signInWithEnterpriseIdentity(input: {
  environmentId: string;
  organizationId: string;
  protocol: Protocol;
  providerUserId: string;
  email: string;
  emailVerified: boolean;
  firstName?: string | null;
  lastName?: string | null;
  ipAddress?: string;
  userAgent?: string;
  mfaContext?: Record<string, unknown>;
}) {
  if (
    !input.environmentId ||
    !input.organizationId ||
    (input.protocol !== "OIDC" && input.protocol !== "SAML") ||
    typeof input.providerUserId !== "string" ||
    !input.providerUserId.trim() ||
    input.providerUserId.length > 255 ||
    typeof input.email !== "string" ||
    input.email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()) ||
    input.emailVerified !== true
  ) {
    throw new EnterpriseIdentityError(
      "The enterprise identity provider did not return a verified email.",
      "INVALID_PROFILE",
    );
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const emailDomain = normalizedEmail.slice(
    normalizedEmail.lastIndexOf("@") + 1,
  );
  const provider = `enterprise-${input.protocol.toLowerCase()}:${input.organizationId}`;

  const connection = await prisma.organizationSsoConnection.findFirst({
    where: {
      organizationId: input.organizationId,
      enabled: true,
      organization: {
        environmentId: input.environmentId,
        ssoDomains: {
          some: {
            normalizedDomain: emailDomain,
            verifiedAt: { not: null },
          },
        },
      },
    },
    select: {
      jitProvisioning: true,
    },
  });

  if (!connection) {
    throw new EnterpriseIdentityError(
      "The organization SSO connection is no longer available.",
      "CONFIGURATION_UNAVAILABLE",
    );
  }

  const identity = await prisma.authIdentity.findUnique({
    where: {
      environmentId_provider_providerUserId: {
        environmentId: input.environmentId,
        provider,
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
          mfaCredential: { select: { enabledAt: true } },
        },
      },
    },
  });

  let user = identity?.user ?? null;

  if (user?.disabledAt) {
    throw new EnterpriseIdentityError(
      "This account is unavailable.",
      "USER_DISABLED",
    );
  }

  if (!user) {
    const existing = await prisma.authUser.findFirst({
      where: { environmentId: input.environmentId, normalizedEmail },
      select: {
        id: true,
        disabledAt: true,
      },
    });

    if (existing?.disabledAt) {
      throw new EnterpriseIdentityError(
        "This account is unavailable.",
        "USER_DISABLED",
      );
    }

    if (!existing && !connection.jitProvisioning) {
      throw new EnterpriseIdentityError(
        "This account has not been provisioned for the organization.",
        "PROVISIONING_DISABLED",
      );
    }

    try {
      user = await prisma.$transaction(async (tx) => {
        let membership = null;

        if (existing) {
          membership = await tx.organizationMember.findUnique({
            where: {
              organizationId_userId: {
                organizationId: input.organizationId,
                userId: existing.id,
              },
            },
            select: { id: true },
          });

          // Reject before updating the account or linking the identity.
          if (!membership && !connection.jitProvisioning) {
            throw new EnterpriseIdentityError(
              "This account is not a member of the organization.",
              "MEMBERSHIP_REQUIRED",
            );
          }
        }

        const account = existing
          ? await tx.authUser.update({
              where: { id: existing.id },
              data: {
                emailVerifiedAt: new Date(),
                firstName: cleanName(input.firstName),
                lastName: cleanName(input.lastName),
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
            })
          : await tx.authUser.create({
              data: {
                environmentId: input.environmentId,
                email: normalizedEmail,
                normalizedEmail,
                firstName: cleanName(input.firstName),
                lastName: cleanName(input.lastName),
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
            userId: account.id,
            provider,
            providerUserId: input.providerUserId,
            providerEmail: normalizedEmail,
          },
        });

        if (!membership) {
          await tx.organizationMember.upsert({
            where: {
              organizationId_userId: {
                organizationId: input.organizationId,
                userId: account.id,
              },
            },
            create: {
              organizationId: input.organizationId,
              userId: account.id,
              role: "MEMBER",
            },
            update: {},
          });
        }

        return {
          ...account,
          disabledAt: null,
          mfaCredential: null,
        };
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new EnterpriseIdentityError(
          "The enterprise identity is already linked to another account.",
          "IDENTITY_CONFLICT",
        );
      }
      throw error;
    }
  }

  if (!user || user.environmentId !== input.environmentId) {
    throw new EnterpriseIdentityError(
      "The account could not be found in this environment.",
      "IDENTITY_CONFLICT",
    );
  }

  // Already-linked identities also receive membership changes atomically.
  if (identity) {
    await prisma.$transaction(async (tx) => {
      const membership = await tx.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: input.organizationId,
            userId: user.id,
          },
        },
        select: { id: true },
      });

      if (!membership && !connection.jitProvisioning) {
        throw new EnterpriseIdentityError(
          "This account is not a member of the organization.",
          "MEMBERSHIP_REQUIRED",
        );
      }

      if (!membership) {
        await tx.organizationMember.upsert({
          where: {
            organizationId_userId: {
              organizationId: input.organizationId,
              userId: user.id,
            },
          },
          create: {
            organizationId: input.organizationId,
            userId: user.id,
            role: "MEMBER",
          },
          update: {},
        });
      }
    });
  }
  const { disabledAt: _disabledAt, mfaCredential, ...safeUser } = user;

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
