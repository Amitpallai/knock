import { prisma } from "database";
import { hashSessionToken } from "@knock/auth-core";

export async function revokePlatformSession(
  token: string,
): Promise<boolean> {
  if (
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    return false;
  }

  const tokenHash = hashSessionToken(token);

  const result = await prisma.platformSession.updateMany({
    where: {
      tokenHash,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });

  return result.count === 1;
}
