import { randomUUID } from "node:crypto";
import { getRedisClient } from "../redis/client";
import { processWebhookDeliveries } from "./delivery";

const LOCK_KEY = "knock:webhooks:delivery-worker";
const LOCK_TTL_MS = 30_000;
const HEARTBEAT_INTERVAL_MS = 10_000;
const POLL_INTERVAL_MS = 1_000;

const RENEW_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`;

const RELEASE_LOCK_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

function waitForNextPoll(
  signal: AbortSignal,
  milliseconds: number,
): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };

    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export async function runWebhookDeliveryWorker(
  signal: AbortSignal,
): Promise<void> {
  const redis = getRedisClient();
  const lockToken = randomUUID();
  let lockHeld = false;
  let heartbeatFailure: unknown;
  let heartbeatInFlight: Promise<void> | undefined;
  let heartbeatTimer: NodeJS.Timeout | undefined;

  const checkHeartbeat = () => {
    if (heartbeatFailure !== undefined) {
      throw new Error("Webhook worker lost its Redis lock.", {
        cause: heartbeatFailure,
      });
    }
  };

  try {
    if (redis.status === "wait") {
      await redis.connect();
    }

    while (!signal.aborted) {
      if (!lockHeld) {
        const acquired = await redis.set(
          LOCK_KEY,
          lockToken,
          "PX",
          LOCK_TTL_MS,
          "NX",
        );

        if (acquired !== "OK") {
          await waitForNextPoll(signal, POLL_INTERVAL_MS);
          continue;
        }

        lockHeld = true;
        heartbeatTimer = setInterval(() => {
          if (heartbeatInFlight || heartbeatFailure !== undefined) {
            return;
          }

          heartbeatInFlight = redis
            .eval(
              RENEW_LOCK_SCRIPT,
              1,
              LOCK_KEY,
              lockToken,
              String(LOCK_TTL_MS),
            )
            .then((renewed) => {
              if (Number(renewed) !== 1) {
                heartbeatFailure = new Error(
                  "Webhook worker no longer owns its Redis lock.",
                );
              }
            })
            .catch((error: unknown) => {
              heartbeatFailure = error;
            })
            .finally(() => {
              heartbeatInFlight = undefined;
            });
        }, HEARTBEAT_INTERVAL_MS);
      }

      if (signal.aborted) {
        break;
      }

      checkHeartbeat();
      const result = await processWebhookDeliveries();
      checkHeartbeat();

      if (result.claimed > 0) {
        console.info(
          "[Knock Webhook Worker] Processed delivery batch.",
          result,
        );
      }

      await waitForNextPoll(signal, POLL_INTERVAL_MS);
    }
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }

    await heartbeatInFlight;

    if (lockHeld) {
      await redis.eval(RELEASE_LOCK_SCRIPT, 1, LOCK_KEY, lockToken);
    }
  }

}

export async function getWebhookDeliveryWorkerHealth(): Promise<{
  running: boolean;
  leaseExpiresInMs: number | null;
}> {
  const redis = getRedisClient();
  if (redis.status === "wait") await redis.connect();
  const ttl = await redis.pttl(LOCK_KEY);
  return {
    running: ttl > 0,
    leaseExpiresInMs: ttl > 0 ? ttl : null,
  };
}
