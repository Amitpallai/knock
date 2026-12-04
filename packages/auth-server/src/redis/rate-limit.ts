import { createHmac } from "node:crypto";
import { getRedisClient } from "./client";

const RATE_LIMIT_SCRIPT = `
local current = redis.call("INCR", KEYS[1])

if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end

local ttl = redis.call("PTTL", KEYS[1])

return { current, ttl }
`;

export interface RateLimitInput {
  namespace: string;
  identifier: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

function validateInput(input: RateLimitInput): void {
  if (
    typeof input.namespace !== "string" ||
    !/^[a-z0-9:_-]{1,80}$/i.test(input.namespace)
  ) {
    throw new Error("Invalid rate-limit namespace.");
  }

  if (
    typeof input.identifier !== "string" ||
    input.identifier.trim().length === 0 ||
    input.identifier.length > 1024
  ) {
    throw new Error("Invalid rate-limit identifier.");
  }

  if (
    !Number.isSafeInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > 100000
  ) {
    throw new Error("Invalid rate limit.");
  }

  if (
    !Number.isSafeInteger(input.windowSeconds) ||
    input.windowSeconds < 1 ||
    input.windowSeconds > 86400
  ) {
    throw new Error("Invalid rate-limit window.");
  }
}

function createIdentifierHash(identifier: string): string {
  const secret = process.env.AUTH_SECRET;

  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("AUTH_SECRET must contain at least 32 bytes.");
  }

  return createHmac("sha256", secret)
    .update(identifier.trim().toLowerCase(), "utf8")
    .digest("hex");
}

export async function consumeRateLimit(
  input: RateLimitInput,
): Promise<RateLimitResult> {
  validateInput(input);

  const identifierHash = createIdentifierHash(input.identifier);
  const redisKey = `knock:rate-limit:${input.namespace}:${identifierHash}`;
  const windowMilliseconds = input.windowSeconds * 1000;

  const redis = getRedisClient();

  if (redis.status === "wait") {
    await redis.connect();
  }

  const result = await redis.eval(
    RATE_LIMIT_SCRIPT,
    1,
    redisKey,
    String(windowMilliseconds),
  ) as [number, number];

  const currentCount = Number(result[0]);
  const ttlMilliseconds = Number(result[1]);

  if (
    !Number.isSafeInteger(currentCount) ||
    !Number.isFinite(ttlMilliseconds)
  ) {
    throw new Error("Redis returned an invalid rate-limit result.");
  }

  const retryAfterSeconds = Math.max(
    1,
    Math.ceil(Math.max(0, ttlMilliseconds) / 1000),
  );

  return {
    allowed: currentCount <= input.limit,
    limit: input.limit,
    remaining: Math.max(0, input.limit - currentCount),
    retryAfterSeconds,
  };
}
