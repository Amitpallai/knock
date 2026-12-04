import { createHash, randomBytes } from "node:crypto";
import { getRedisClient } from "@knock/auth-server";
import type { HostedOAuthContext } from "./hosted-oauth";

const TRANSACTION_TTL_SECONDS = 600;
const KEY_PREFIX = "knock:social-oauth:v1:";

export type SocialOAuthProvider = "google" | "github";

export interface SocialOAuthTransaction {
  provider: SocialOAuthProvider;
  context: HostedOAuthContext;
  codeVerifier: string;
  nonce: string;
}

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

function stateKey(state: string): string {
  return `${KEY_PREFIX}${createHash("sha256")
    .update(state, "utf8")
    .digest("hex")}`;
}

function getConnectedRedis() {
  const redis = getRedisClient();

  return (async () => {
    if (redis.status === "wait") {
      await redis.connect();
    }

    return redis;
  })();
}

function isProvider(value: unknown): value is SocialOAuthProvider {
  return value === "google" || value === "github";
}

function isHostedOAuthContext(value: unknown): value is HostedOAuthContext {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const context = value as Record<string, unknown>;

  return (
    typeof context.environmentId === "string" &&
    context.environmentId.length > 0 &&
    typeof context.environmentName === "string" &&
    typeof context.applicationName === "string" &&
    typeof context.redirectUri === "string" &&
    typeof context.state === "string" &&
    typeof context.codeChallenge === "string" &&
    Array.isArray(context.scopes) &&
    context.scopes.every((scope) => typeof scope === "string")
  );
}

function isTransaction(value: unknown): value is SocialOAuthTransaction {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const transaction = value as Record<string, unknown>;

  return (
    isProvider(transaction.provider) &&
    isHostedOAuthContext(transaction.context) &&
    typeof transaction.codeVerifier === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(transaction.codeVerifier) &&
    typeof transaction.nonce === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(transaction.nonce)
  );
}

export async function createSocialOAuthTransaction(input: {
  provider: SocialOAuthProvider;
  context: HostedOAuthContext;
}): Promise<{
  state: string;
  authorizationUrlParameters: {
    codeChallenge: string;
    codeChallengeMethod: "S256";
    nonce: string;
  };
}> {
  if (!isProvider(input.provider) || !isHostedOAuthContext(input.context)) {
    throw new Error("Invalid social OAuth transaction input.");
  }

  const state = randomToken();
  const codeVerifier = randomToken();
  const nonce = randomToken();

  const transaction: SocialOAuthTransaction = {
    provider: input.provider,
    context: input.context,
    codeVerifier,
    nonce,
  };

  const redis = await getConnectedRedis();
  const result = await redis.set(
    stateKey(state),
    JSON.stringify(transaction),
    "EX",
    TRANSACTION_TTL_SECONDS,
    "NX",
  );

  if (result !== "OK") {
    throw new Error("Unable to create social OAuth transaction.");
  }

  const codeChallenge = createHash("sha256")
    .update(codeVerifier, "utf8")
    .digest("base64url");

  return {
    state,
    authorizationUrlParameters: {
      codeChallenge,
      codeChallengeMethod: "S256",
      nonce,
    },
  };
}

export async function consumeSocialOAuthTransaction(input: {
  state: string;
  expectedProvider: SocialOAuthProvider;
}): Promise<SocialOAuthTransaction | null> {
  if (
    typeof input.state !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.state) ||
    !isProvider(input.expectedProvider)
  ) {
    return null;
  }

  const redis = await getConnectedRedis();
  const stored = await redis.getdel(stateKey(input.state));

  if (!stored || typeof stored !== "string") {
    return null;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }

  if (!isTransaction(parsed) || parsed.provider !== input.expectedProvider) {
    return null;
  }

  return parsed;
}
