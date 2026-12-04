import { prisma } from "database";
import { hashSessionToken } from "@knock/auth-core";

export async function validatePlatformSession(token: string) {
  if (
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    return null;
  }

  const tokenHash = hashSessionToken(token);
  const now = new Date();

  const session = await prisma.platformSession.findFirst({
    where: {
      tokenHash,
      revokedAt: null,
      expiresAt: { gt: now },
    },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          imageUrl: true,
          emailVerifiedAt: true,
        },
      },
    },
  });

  return session;
}
