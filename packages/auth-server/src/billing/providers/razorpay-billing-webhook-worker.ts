import { prisma } from "database";
import { dispatchRazorpayBillingWebhook } from "./razorpay-webhook-dispatcher";
import { RAZORPAY_WEBHOOK_MAX_ATTEMPTS } from "./razorpay-webhook-retry";

const POLL_INTERVAL_MS = 30_000;
const BATCH_SIZE = 25;
const MAX_ATTEMPTS = RAZORPAY_WEBHOOK_MAX_ATTEMPTS;

const SUPPORTED_EVENTS = [
  "subscription.authenticated",
  "subscription.activated",
  "subscription.pending",
  "subscription.halted",
  "subscription.cancelled",
  "subscription.completed",
  "payment.authorized",
  "payment.captured",
  "payment.failed",
  "refund.created",
  "refund.processed",
  "refund.failed",
] as const;

type WorkerDatabase = Pick<typeof prisma, "billingWebhookEvent">;
type Dispatcher = typeof dispatchRazorpayBillingWebhook;

export interface RazorpayBillingWebhookBatchResult {
  selected: number;
  processed: number;
  deferred: number;
  failed: number;
  skipped: number;
}

function waitForNextPoll(
  signal: AbortSignal,
  milliseconds: number,
): Promise<void> {
  if (signal.aborted) return Promise.resolve();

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

export async function processPendingRazorpayBillingWebhooks(
  dependencies: {
    db?: WorkerDatabase;
    dispatch?: Dispatcher;
    batchSize?: number;
    maxAttempts?: number;
  } = {},
): Promise<RazorpayBillingWebhookBatchResult> {
  const db = dependencies.db ?? prisma;
  const dispatch = dependencies.dispatch ?? dispatchRazorpayBillingWebhook;
  const batchSize = dependencies.batchSize ?? BATCH_SIZE;
  const maxAttempts = dependencies.maxAttempts ?? MAX_ATTEMPTS;

  if (
    !Number.isSafeInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 100 ||
    !Number.isSafeInteger(maxAttempts) ||
    maxAttempts < 1
  ) {
    throw new Error("Invalid Razorpay billing worker configuration.");
  }

  const events = await db.billingWebhookEvent.findMany({
    where: {
      processedAt: null,
      eventType: { in: [...SUPPORTED_EVENTS] },
      processingAttempts: { lt: maxAttempts },
      deadLetteredAt: null,
      OR: [
        { nextAttemptAt: null },
        { nextAttemptAt: { lte: new Date() } },
      ],
    },
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    take: batchSize,
    select: {
      id: true,
      eventType: true,
      processingAttempts: true,
    },
  });

  const result: RazorpayBillingWebhookBatchResult = {
    selected: events.length,
    processed: 0,
    deferred: 0,
    failed: 0,
    skipped: 0,
  };

  for (const event of events) {
    try {
      const dispatchResult = await dispatch({
        eventRecordId: event.id,
      });

      if (dispatchResult.deferred) {
        result.deferred += 1;
      } else if (dispatchResult.duplicate) {
        result.skipped += 1;
      } else if (dispatchResult.processed) {
        result.processed += 1;
      } else {
        result.skipped += 1;
      }
    } catch {
      // Processors persist a sanitized error code and increment attempts.
      // Do not log provider payloads, payment identifiers, or raw errors.
      result.failed += 1;
    }
  }

  return result;
}

export async function runRazorpayBillingWebhookWorker(
  signal: AbortSignal,
  dependencies: {
    processBatch?: typeof processPendingRazorpayBillingWebhooks;
    pollIntervalMs?: number;
  } = {},
): Promise<void> {
  const processBatch =
    dependencies.processBatch ?? processPendingRazorpayBillingWebhooks;
  const pollIntervalMs = dependencies.pollIntervalMs ?? POLL_INTERVAL_MS;

  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 1_000) {
    throw new Error("Invalid Razorpay billing worker poll interval.");
  }

  while (!signal.aborted) {
    const result = await processBatch();

    if (result.selected > 0) {
      console.info(
        "[Knock Razorpay Billing Worker] Batch completed.",
        result,
      );
    }

    await waitForNextPoll(signal, pollIntervalMs);
  }
}
