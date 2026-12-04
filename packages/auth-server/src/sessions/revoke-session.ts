import { prisma } from "database";
import { hashSessionToken } from "@knock/auth-core";

export async function revokeSession(
  token: string,
  environmentId: string,
): Promise<boolean> {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    !environmentId
  ) {
    return false;
  }

  const tokenHash = hashSessionToken(token);

  const result = await prisma.authSession.updateMany({
    where: {
      tokenHash,
      environmentId,
      revokedAt: null,
    },
    data: {
      revokedAt: new Date(),
    },
  });

  return result.count === 1;
}