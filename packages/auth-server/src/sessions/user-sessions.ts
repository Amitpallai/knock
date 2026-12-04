import { prisma } from "database";

export async function listUserSessions(
  environmentId: string,
  userId: string,
) {
  if (!environmentId || !userId) {
    return [];
  }

  return prisma.authSession.findMany({
    where: {
      environmentId,
      userId,
      revokedAt: null,
      expiresAt: {
        gt: new Date(),
      },
    },
    select: {
      id: true,
      ipAddress: true,
      userAgent: true,
      createdAt: true,
      lastActiveAt: true,
      expiresAt: true,
    },
    orderBy: {
      lastActiveAt: "desc",
    },
  });
}

export async function revokeUserSession(input: {
  environmentId: string;
  userId: string;
  sessionId: string;
}) {
  if (
    !input.environmentId ||
    !input.userId ||
    !input.sessionId
  ) {
    return false;
  }

  const result = await prisma.authSession.updateMany({
    where: {
      id: input.sessionId,
      environmentId: input.environmentId,
      userId: input.userId,
      revokedAt: null,
      expiresAt: {
        gt: new Date(),
      },
    },
    data: {
      revokedAt: new Date(),
    },
  });

  return result.count === 1;
}

export async function revokeOtherUserSessions(input: {
  environmentId: string;
  userId: string;
  currentSessionId: string;
}) {
  if (
    !input.environmentId ||
    !input.userId ||
    !input.currentSessionId
  ) {
    return 0;
  }

  const result = await prisma.authSession.updateMany({
    where: {
      environmentId: input.environmentId,
      userId: input.userId,
      id: {
        not: input.currentSessionId,
      },
      revokedAt: null,
      expiresAt: {
        gt: new Date(),
      },
    },
    data: {
      revokedAt: new Date(),
    },
  });

  return result.count;
}
