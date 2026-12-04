import { prisma } from "database";
import { hashSessionToken } from "@knock/auth-core";

export async function validateSession(
  token: string,
  environmentId: string,
) {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    !environmentId
  ) {
    return null;
  }

  const tokenHash = hashSessionToken(token);
  const now = new Date();

  const session = await prisma.authSession.findFirst({
    where: {
      tokenHash,
      environmentId,
      revokedAt: null,
      expiresAt: {
        gt: now,
      },
      user: {
        is: {
          environmentId,
          disabledAt: null,
        },
      },
    },
    select: {
      id: true,
      environmentId: true,
      userId: true,
      activeOrganizationId: true,
      expiresAt: true,
      createdAt: true,
      lastActiveAt: true,
      user: {
        select: {
          id: true,
          email: true,
          username: true,
          firstName: true,
          lastName: true,
          imageUrl: true,
          emailVerifiedAt: true,
          mfaCredential: { select: { enabledAt: true } },
        },
      },
      activeOrganization: {
        select: {
          requireVerifiedEmail: true,
          requireMfa: true,
          sessionMaxLifetimeSeconds: true,
          sessionIdleTimeoutSeconds: true,
        },
      },
    },
  });

  if (!session) {
    return null;
  }

  const organization = session.activeOrganization;
  const maximumLifetimeExpired =
    organization?.sessionMaxLifetimeSeconds !== null &&
    organization?.sessionMaxLifetimeSeconds !== undefined &&
    session.createdAt.getTime() +
      organization.sessionMaxLifetimeSeconds * 1000 <=
      now.getTime();
  const idleTimeoutExpired =
    organization?.sessionIdleTimeoutSeconds !== null &&
    organization?.sessionIdleTimeoutSeconds !== undefined &&
    (session.lastActiveAt ?? session.createdAt).getTime() +
      organization.sessionIdleTimeoutSeconds * 1000 <=
      now.getTime();

  if (maximumLifetimeExpired || idleTimeoutExpired) {
    await prisma.authSession.updateMany({
      where: { id: session.id, environmentId, revokedAt: null },
      data: { revokedAt: now },
    });
    return null;
  }

  if (
    (organization?.requireVerifiedEmail && !session.user.emailVerifiedAt) ||
    (organization?.requireMfa && !session.user.mfaCredential?.enabledAt)
  ) {
    await prisma.authSession.updateMany({
      where: {
        id: session.id,
        environmentId,
        revokedAt: null,
        activeOrganizationId: session.activeOrganizationId,
      },
      data: { activeOrganizationId: null },
    });
    return null;
  }

  const updated = await prisma.authSession.updateMany({
    where: {
      id: session.id,
      environmentId,
      revokedAt: null,
      expiresAt: {
        gt: now,
      },
      user: {
        is: {
          environmentId,
          disabledAt: null,
        },
      },
    },
    data: {
      lastActiveAt: now,
    },
  });

  if (updated.count !== 1) {
    return null;
  }

  return session;
}
