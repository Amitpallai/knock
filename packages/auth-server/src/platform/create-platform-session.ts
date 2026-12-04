import { prisma } from "database";
import { generateSessionToken } from "@knock/auth-core";

const DEFAULT_TTL_SECONDS = 60 * 60 * 24 * 30;
const MAX_TTL_SECONDS = 60 * 60 * 24 * 90;

export interface CreatePlatformSessionInput {
  userId: string;
  ipAddress?: string;
  userAgent?: string;
  ttlSeconds?: number;
}

export async function createPlatformSession(
  input: CreatePlatformSessionInput,
) {
  const ttlSeconds = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;

  if (
    !input.userId ||
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds <= 0 ||
    ttlSeconds > MAX_TTL_SECONDS
  ) {
    throw new Error("Invalid platform session input.");
  }

  const user = await prisma.platformUser.findUnique({
    where: { id: input.userId },
    select: { id: true },
  });

  if (!user) {
    throw new Error("Platform user not found.");
  }

  const generated = generateSessionToken();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  const session = await prisma.platformSession.create({
    data: {
      userId: user.id,
      tokenHash: generated.tokenHash,
      expiresAt,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      createdAt: true,
    },
  });

  return {
    token: generated.token,
    session,
  };
}
