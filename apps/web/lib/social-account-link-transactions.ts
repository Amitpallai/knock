import { createHash, randomBytes } from "node:crypto";
import { getRedisClient } from "@knock/auth-server";

export type SocialAccountLinkProvider = "google" | "github";

export interface SocialAccountLinkTransaction {
  provider: SocialAccountLinkProvider;
  environmentId: string;
  userId: string;
  sessionId: string;
  codeVerifier: string;
  nonce: string;
}

const TRANSACTION_TTL_SECONDS = 600;
const KEY_PREFIX = "knock:social-account-link:v1:";

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

function isProvider(value: unknown): value is SocialAccountLinkProvider {
  return value === "google" || value === "github";
}

function isValidTransaction(
  value: unknown,
): value is SocialAccountLinkTransaction {
  if (!value || typeof value !== "object") return false;

  const transaction = value as Record<string, unknown>;

  return (
    isProvider(transaction.provider) &&
    typeof transaction.environmentId === "string" &&
    transaction.environmentId.length > 0 &&
    typeof transaction.userId === "string" &&
    transaction.userId.length > 0 &&
    typeof transaction.sessionId === "string" &&
    transaction.sessionId.length > 0 &&
    typeof transaction.codeVerifier === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(transaction.codeVerifier) &&
    typeof transaction.nonce === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(transaction.nonce)
  );
}

export async function createSocialAccountLinkTransaction(input: {
  provider: SocialAccountLinkProvider;
  environmentId: string;
  userId: string;
  sessionId: string;
}) {
  if (
    !isProvider(input.provider) ||
    !input.environmentId ||
    !input.userId ||
    !input.sessionId
  ) {
    throw new Error("Invalid social account link transaction input.");
  }

  const state = randomToken();
  const codeVerifier = randomToken();
  const nonce = randomToken();
  const codeChallenge = hashToken(codeVerifier);

  const transaction: SocialAccountLinkTransaction = {
    provider: input.provider,
    environmentId: input.environmentId,
    userId: input.userId,
    sessionId: input.sessionId,
    codeVerifier,
    nonce,
  };

  const redis = getRedisClient();
  const result = await redis.set(
    `${KEY_PREFIX}${hashToken(state)}`,
    JSON.stringify(transaction),
    "EX",
    TRANSACTION_TTL_SECONDS,
    "NX",
  );

  if (result !== "OK") {
    throw new Error("Unable to create a unique social account link transaction.");
  }

  return {
    state,
    codeVerifier,
    nonce,
    codeChallenge,
    expiresIn: TRANSACTION_TTL_SECONDS,
  };
}

export async function consumeSocialAccountLinkTransaction(input: {
  state: string;
  expectedProvider: SocialAccountLinkProvider;
}): Promise<SocialAccountLinkTransaction | null> {
  if (
    typeof input.state !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.state) ||
    !isProvider(input.expectedProvider)
  ) {
    return null;
  }

  const redis = getRedisClient();
  const stored = await redis.getdel(
    `${KEY_PREFIX}${hashToken(input.state)}`,
  );

  if (!stored) return null;

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }

  if (
    !isValidTransaction(parsed) ||
    parsed.provider !== input.expectedProvider
  ) {
    return null;
  }

  return parsed;
}