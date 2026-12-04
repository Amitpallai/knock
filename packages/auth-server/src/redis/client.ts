import Redis from "ioredis";

let redis: Redis | undefined;

function getRedisUrl(): string {
  const url = process.env.REDIS_URL?.trim();

  if (!url) {
    throw new Error("REDIS_URL is not configured.");
  }

  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    throw new Error("REDIS_URL is invalid.");
  }

  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new Error("REDIS_URL must use redis:// or rediss://.");
  }

  return url;
}

export function getRedisClient(): Redis {
  if (redis) {
    return redis;
  }

  redis = new Redis(getRedisUrl(), {
    lazyConnect: true,
    enableReadyCheck: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5000,
    retryStrategy(times) {
      return Math.min(times * 200, 2000);
    },
  });

  redis.on("error", (error) => {
    console.error("[Knock Redis]", error.message);
  });

  return redis;
}

export async function closeRedisConnection(): Promise<void> {
  if (!redis) {
    return;
  }

  const client = redis;
  redis = undefined;

  if (client.status !== "end") {
    await client.quit();
  }
}
