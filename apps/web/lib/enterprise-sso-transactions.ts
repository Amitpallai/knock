import { createHash, randomBytes } from "node:crypto";
import { getRedisClient } from "@knock/auth-server";
import type { HostedOAuthContext } from "./hosted-oauth";

const TRANSACTION_TTL_SECONDS = 600;
const KEY_PREFIX = "knock:enterprise-sso:v1:";

export type EnterpriseSsoProtocol = "OIDC" | "SAML";

export type EnterpriseSsoTransaction = {
  organizationId: string;
  connectionId: string;
  protocol: EnterpriseSsoProtocol;
  domain: string;
  context: HostedOAuthContext;
  codeVerifier: string;
  nonce: string;
};

function randomToken() {
  return randomBytes(32).toString("base64url");
}

function keyForState(state: string) {
  const hash = createHash("sha256").update(state, "utf8").digest("hex");
  return `${KEY_PREFIX}${hash}`;
}

async function connectedRedis() {
  const redis = getRedisClient();
  if (redis.status === "wait") await redis.connect();
  return redis;
}

function isContext(value: unknown): value is HostedOAuthContext {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const context = value as Record<string, unknown>;

  return (
    typeof context.environmentId === "string" &&
    typeof context.environmentName === "string" &&
    typeof context.applicationName === "string" &&
    typeof context.redirectUri === "string" &&
    typeof context.state === "string" &&
    typeof context.codeChallenge === "string" &&
    Array.isArray(context.scopes) &&
    context.scopes.every((scope) => typeof scope === "string")
  );
}

function isTransaction(value: unknown): value is EnterpriseSsoTransaction {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const transaction = value as Record<string, unknown>;

  return (
    typeof transaction.organizationId === "string" &&
    typeof transaction.connectionId === "string" &&
    (transaction.protocol === "OIDC" || transaction.protocol === "SAML") &&
    typeof transaction.domain === "string" &&
    isContext(transaction.context) &&
    typeof transaction.codeVerifier === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(transaction.codeVerifier) &&
    typeof transaction.nonce === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(transaction.nonce)
  );
}

export async function createEnterpriseSsoTransaction(input: {
  organizationId: string;
  connectionId: string;
  protocol: EnterpriseSsoProtocol;
  domain: string;
  context: HostedOAuthContext;
}) {
  const state = randomToken();
  const transaction: EnterpriseSsoTransaction = {
    ...input,
    codeVerifier: randomToken(),
    nonce: randomToken(),
  };
  const redis = await connectedRedis();
  const result = await redis.set(
    keyForState(state),
    JSON.stringify(transaction),
    "EX",
    TRANSACTION_TTL_SECONDS,
    "NX",
  );

  if (result !== "OK") {
    throw new Error("Unable to create enterprise SSO transaction.");
  }

  const codeChallenge = createHash("sha256")
    .update(transaction.codeVerifier, "utf8")
    .digest("base64url");

  return {
    state,
    nonce: transaction.nonce,
    codeChallenge,
  };
}

export async function consumeEnterpriseSsoTransaction(input: {
  state: string;
  protocol: EnterpriseSsoProtocol;
}) {
  if (
    typeof input.state !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.state) ||
    (input.protocol !== "OIDC" && input.protocol !== "SAML")
  ) {
    return null;
  }

  const redis = await connectedRedis();
  const stored = await redis.getdel(keyForState(input.state));
  if (typeof stored !== "string") return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }

  if (!isTransaction(parsed) || parsed.protocol !== input.protocol) {
    return null;
  }

  return parsed;
}
