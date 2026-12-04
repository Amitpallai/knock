import { prisma } from "database";
import { generateSessionToken } from "@knock/auth-core";

const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const MAX_SESSION_TTL_SECONDS = 60 * 60 * 24 * 90;

export interface CreateSessionInput {
  environmentId: string;
  userId: string;
  ipAddress?: string;
  userAgent?: string;
  ttlSeconds?: number;
}

export async function createSession(input: CreateSessionInput) {
  const ttlSeconds =
    input.ttlSeconds ?? DEFAULT_SESSION_TTL_SECONDS;

  if (
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds <= 0 ||
    ttlSeconds > MAX_SESSION_TTL_SECONDS
  ) {
    throw new Error("Invalid session lifetime.");
  }

  if (!input.environmentId || !input.userId) {
    throw new Error("Environment ID and user ID are required.");
  }

  // Verify that the user belongs to the requested environment.
  const user = await prisma.authUser.findFirst({
    where: {
      id: input.userId,
      environmentId: input.environmentId,
      disabledAt: null,
    },
    select: {
      id: true,
    },
  });

  if (!user) {
    throw new Error("User not found in this environment.");
  }

  const generated = generateSessionToken();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  const session = await prisma.authSession.create({
    data: {
      environmentId: input.environmentId,
      userId: input.userId,
      tokenHash: generated.tokenHash,
      expiresAt,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    },
    select: {
      id: true,
      environmentId: true,
      userId: true,
      expiresAt: true,
      createdAt: true,
    },
  });

  // Return the raw token once. Never store it in the database.
  return {
    token: generated.token,
    session,
  };
}