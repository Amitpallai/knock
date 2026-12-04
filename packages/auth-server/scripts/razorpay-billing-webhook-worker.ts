import { prisma } from "database";
import { runRazorpayBillingWebhookWorker } from "../src/billing/providers/razorpay-billing-webhook-worker";

const shutdownController = new AbortController();
const shutdownSignals = ["SIGINT", "SIGTERM"] as const;

function handleShutdown(signal: (typeof shutdownSignals)[number]): void {
  console.info(
    `[Knock Razorpay Billing Worker] Received ${signal}; shutting down.`,
  );
  shutdownController.abort();
}

for (const signal of shutdownSignals) {
  process.on(signal, handleShutdown);
}

async function main(): Promise<void> {
  let exitCode = 0;

  try {
    await runRazorpayBillingWebhookWorker(shutdownController.signal);
  } catch {
    console.error(
      "[Knock Razorpay Billing Worker] Fatal worker error.",
    );
    exitCode = 1;
  } finally {
    for (const signal of shutdownSignals) {
      process.off(signal, handleShutdown);
    }

    try {
      await prisma.$disconnect();
    } catch {
      console.error(
        "[Knock Razorpay Billing Worker] Database cleanup failed.",
      );
      exitCode = 1;
    }
  }

  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

void main();
