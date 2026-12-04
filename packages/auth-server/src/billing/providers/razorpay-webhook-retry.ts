import { prisma } from "database";
import type { Prisma } from "database";

export const RAZORPAY_WEBHOOK_MAX_ATTEMPTS = 10;
const BASE_RETRY_DELAY_MS = 60_000;
const MAX_RETRY_DELAY_MS = 60 * 60_000;

export function getRazorpayWebhookRetryDelayMs(
  failedAttempt: number,
): number {
  if (!Number.isSafeInteger(failedAttempt) || failedAttempt < 1) {
    throw new Error("Invalid webhook retry attempt.");
  }

  return Math.min(
    BASE_RETRY_DELAY_MS * 2 ** (failedAttempt - 1),
    MAX_RETRY_DELAY_MS,
  );
}

type RetryDatabase = Pick<typeof prisma, "$transaction">;

export async function recordRazorpayWebhookFailure(
  db: RetryDatabase,
  eventRecordId: string,
  failureCode: string,
  options: {
    now?: Date;
    maxAttempts?: number;
  } = {},
): Promise<"recorded" | "skipped"> {
  const now = options.now ?? new Date();
  const maxAttempts =
    options.maxAttempts ?? RAZORPAY_WEBHOOK_MAX_ATTEMPTS;

  if (
    !eventRecordId.trim() ||
    !Number.isSafeInteger(maxAttempts) ||
    maxAttempts < 1 ||
    Number.isNaN(now.getTime())
  ) {
    throw new Error("Invalid webhook failure recording input.");
  }

  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${eventRecordId}, 0)
      )
    `;

    const event = await tx.billingWebhookEvent.findUnique({
      where: { id: eventRecordId },
      select: {
        id: true,
        processedAt: true,
        processingAttempts: true,
        deadLetteredAt: true,
      },
    });

    if (
      !event ||
      event.processedAt ||
      event.deadLetteredAt
    ) {
      return "skipped";
    }

    const nextAttempt = event.processingAttempts + 1;
    const deadLettered = nextAttempt >= maxAttempts;

    await tx.billingWebhookEvent.update({
      where: { id: eventRecordId },
      data: {
        processingAttempts: nextAttempt,
        lastAttemptAt: now,
        nextAttemptAt: deadLettered
          ? null
          : new Date(
              now.getTime() +
                getRazorpayWebhookRetryDelayMs(nextAttempt),
            ),
        deadLetteredAt: deadLettered ? now : null,
        lastError: failureCode,
      },
    });

    return "recorded";
  });
}