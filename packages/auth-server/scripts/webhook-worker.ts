import { prisma } from "database";
import { closeRedisConnection } from "../src/redis/client";
import { runWebhookDeliveryWorker } from "../src/webhooks/worker";

const shutdownController = new AbortController();
const shutdownSignals = ["SIGINT", "SIGTERM"] as const;

function handleShutdown(signal: (typeof shutdownSignals)[number]): void {
  console.info(`[Knock Webhook Worker] Received ${signal}; shutting down.`);
  shutdownController.abort();
}

for (const signal of shutdownSignals) {
  process.on(signal, handleShutdown);
}

async function main(): Promise<void> {
  let exitCode = 0;

  try {
    await runWebhookDeliveryWorker(shutdownController.signal);
  } catch (error) {
    console.error("[Knock Webhook Worker] Fatal worker error.", error);
    exitCode = 1;
  } finally {
    for (const signal of shutdownSignals) {
      process.off(signal, handleShutdown);
    }

    const cleanupResults = await Promise.allSettled([
      closeRedisConnection(),
      prisma.$disconnect(),
    ]);

    for (const result of cleanupResults) {
      if (result.status === "rejected") {
        console.error(
          "[Knock Webhook Worker] Shutdown cleanup failed.",
          result.reason,
        );
        exitCode = 1;
      }
    }
  }

  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

void main();
