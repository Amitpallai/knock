import { prisma } from "database";
import {
  RAZORPAY_WEBHOOK_MAX_ATTEMPTS,
  recordRazorpayWebhookFailure,
} from "./razorpay-webhook-retry";
import type { Prisma } from "database";

type SubscriptionStatus =
  | "CREATED"
  | "AUTHENTICATED"
  | "ACTIVE"
  | "PENDING"
  | "HALTED"
  | "CANCELLED"
  | "COMPLETED"
  | "EXPIRED";

type ProcessorDatabase = Pick<
  typeof prisma,
  "$transaction" | "billingWebhookEvent"
>;

const EVENT_STATUS: Record<string, SubscriptionStatus> = {
  "subscription.authenticated": "AUTHENTICATED",
  "subscription.activated": "ACTIVE",
  "subscription.pending": "PENDING",
  "subscription.halted": "HALTED",
  "subscription.cancelled": "CANCELLED",
  "subscription.completed": "COMPLETED",
};

const ALLOWED_TRANSITIONS: Record<
  SubscriptionStatus,
  readonly SubscriptionStatus[]
> = {
  CREATED: [
    "AUTHENTICATED",
    "ACTIVE",
    "PENDING",
    "HALTED",
    "CANCELLED",
    "COMPLETED",
    "EXPIRED",
  ],
  AUTHENTICATED: [
    "ACTIVE",
    "PENDING",
    "HALTED",
    "CANCELLED",
    "COMPLETED",
    "EXPIRED",
  ],
  ACTIVE: [
    "PENDING",
    "HALTED",
    "CANCELLED",
    "COMPLETED",
    "EXPIRED",
  ],
  PENDING: [
    "ACTIVE",
    "HALTED",
    "CANCELLED",
    "COMPLETED",
    "EXPIRED",
  ],
  HALTED: [
    "ACTIVE",
    "CANCELLED",
    "COMPLETED",
    "EXPIRED",
  ],
  CANCELLED: [],
  COMPLETED: [],
  EXPIRED: [],
};

export class RazorpaySubscriptionProcessingError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "UNSUPPORTED_EVENT"
      | "PROCESSING_FAILED",
  ) {
    super(message);
    this.name = "RazorpaySubscriptionProcessingError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function unixDate(value: unknown): Date | undefined {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    return undefined;
  }

  const date = new Date(value * 1000);

  return Number.isNaN(date.getTime()) ? undefined : date;
}

export async function processRazorpaySubscriptionWebhook(
  input: {
    eventRecordId: string;
  },
  dependencies: {
    db?: ProcessorDatabase;
  } = {},
) {
  const eventRecordId = input.eventRecordId?.trim();

  if (!eventRecordId || eventRecordId.length > 255) {
    throw new RazorpaySubscriptionProcessingError(
      "Invalid webhook event record ID.",
      "INVALID_INPUT",
    );
  }

  const db = dependencies.db ?? prisma;

  try {
    return await db.$transaction(async (tx) => {
      // Serialize concurrent attempts for this event.
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${eventRecordId}, 0)
        )
      `;

      const event = await tx.billingWebhookEvent.findUnique({
        where: {
          id: eventRecordId,
        },
        select: {
          id: true,
          eventType: true,
          payload: true,
          processedAt: true,
          processingAttempts: true,
          nextAttemptAt: true,
          deadLetteredAt: true,
        },
      });

      if (!event) {
        throw new RazorpaySubscriptionProcessingError(
          "Webhook event record was not found.",
          "NOT_FOUND",
        );
      }

      if (event.processedAt !== null) {
        return {
          processed: false as const,
          duplicate: true as const,
        };
      }

      if (
        event.deadLetteredAt !== null ||
        event.processingAttempts >= RAZORPAY_WEBHOOK_MAX_ATTEMPTS ||
        (event.nextAttemptAt !== null &&
          event.nextAttemptAt.getTime() > Date.now())
      ) {
        return {
          processed: false as const,
          duplicate: false as const,
          deferred: true as const,
        };
      }

      const targetStatus = EVENT_STATUS[event.eventType];

      if (!targetStatus) {
        throw new RazorpaySubscriptionProcessingError(
          "This event is not handled by the subscription processor.",
          "UNSUPPORTED_EVENT",
        );
      }

      const payload = event.payload;

      if (!isRecord(payload) || !isRecord(payload.subscription)) {
        throw new RazorpaySubscriptionProcessingError(
          "Subscription webhook payload is invalid.",
          "PROCESSING_FAILED",
        );
      }

      const providerEventAt = unixDate(payload.created_at);

      if (!providerEventAt) {
        throw new RazorpaySubscriptionProcessingError(
          "Provider webhook event timestamp is missing or invalid.",
          "PROCESSING_FAILED",
        );
      }

      const subscriptionEntity = payload.subscription.entity;

      if (!isRecord(subscriptionEntity)) {
        throw new RazorpaySubscriptionProcessingError(
          "Subscription entity is missing from the webhook.",
          "PROCESSING_FAILED",
        );
      }

      const providerSubscriptionId = subscriptionEntity.id;

      if (
        typeof providerSubscriptionId !== "string" ||
        !providerSubscriptionId.trim()
      ) {
        throw new RazorpaySubscriptionProcessingError(
          "Provider subscription ID is missing.",
          "PROCESSING_FAILED",
        );
      }

      const localSubscription =
        await tx.billingSubscription.findUnique({
          where: {
            razorpaySubscriptionId: providerSubscriptionId,
          },
          select: {
            id: true,
            status: true,
            lastProviderEventAt: true,
          },
        });

      if (!localSubscription) {
        throw new RazorpaySubscriptionProcessingError(
          "Matching local subscription was not found.",
          "NOT_FOUND",
        );
      }

      const currentStatus =
        localSubscription.status as SubscriptionStatus;

      const lastProviderEventAt =
        localSubscription.lastProviderEventAt;

      // Provider timestamps, not server receipt times, determine event order.
      if (
        lastProviderEventAt instanceof Date &&
        providerEventAt.getTime() < lastProviderEventAt.getTime()
      ) {
        await tx.billingWebhookEvent.update({
          where: {
            id: event.id,
          },
          data: {
            processedAt: new Date(),
            processingAttempts: {
              increment: 1,
            },
            lastAttemptAt: new Date(),
            nextAttemptAt: null,
            deadLetteredAt: null,
            lastError: null,
          },
        });

        return {
          processed: true as const,
          duplicate: false as const,
          stale: true as const,
          subscriptionUpdated: false as const,
          subscriptionStatus: currentStatus,
        };
      }

      const transitionAllowed =
        currentStatus === targetStatus ||
        ALLOWED_TRANSITIONS[currentStatus]?.includes(targetStatus) === true;

      // Advance the provider event watermark even if the status transition
      // is disallowed. This prevents an older event from being applied later.
      const updateData: Prisma.BillingSubscriptionUpdateInput = {
        lastProviderEventAt: providerEventAt,
      };

      if (transitionAllowed) {
        updateData.status = targetStatus;

        const customerId = subscriptionEntity.customer_id;

        if (
          typeof customerId === "string" &&
          customerId.trim()
        ) {
          updateData.razorpayCustomerId = customerId;
        }

        const currentPeriodStart = unixDate(
          subscriptionEntity.current_start,
        );
        const currentPeriodEnd = unixDate(
          subscriptionEntity.current_end,
        );
        const nextChargeAt = unixDate(
          subscriptionEntity.charge_at,
        );
        const canceledAt = unixDate(
          subscriptionEntity.ended_at,
        );

        if (currentPeriodStart) {
          updateData.currentPeriodStart = currentPeriodStart;
        }

        if (currentPeriodEnd) {
          updateData.currentPeriodEnd = currentPeriodEnd;
        }

        if (nextChargeAt) {
          updateData.nextChargeAt = nextChargeAt;
        }

        if (targetStatus === "CANCELLED" && canceledAt) {
          updateData.canceledAt = canceledAt;
        }
      }

      await tx.billingSubscription.update({
        where: {
          id: localSubscription.id,
        },
        data: updateData,
      });

      // Mark the event processed in the same transaction as the update.
      await tx.billingWebhookEvent.update({
        where: {
          id: event.id,
        },
        data: {
          processedAt: new Date(),
          processingAttempts: {
            increment: 1,
          },
          lastAttemptAt: new Date(),
          nextAttemptAt: null,
          deadLetteredAt: null,
          lastError: null,
        },
      });

      return {
        processed: true as const,
        duplicate: false as const,
        subscriptionUpdated: transitionAllowed,
        subscriptionStatus: transitionAllowed
          ? targetStatus
          : currentStatus,
      };
    });
  } catch (error) {
    if (
      error instanceof RazorpaySubscriptionProcessingError &&
      error.code === "UNSUPPORTED_EVENT"
    ) {
      throw error;
    }

    const failureCode =
      error instanceof RazorpaySubscriptionProcessingError
        ? error.code
        : "PROCESSING_FAILED";

    // Keep error records sanitized. Never persist provider payloads or secrets.
    try {
      await recordRazorpayWebhookFailure(
        db,
        eventRecordId,
        failureCode,
      );
    } catch {
      // The original processing failure remains the relevant error.
    }

    throw new RazorpaySubscriptionProcessingError(
      "Unable to process the Razorpay subscription webhook.",
      "PROCESSING_FAILED",
    );
  }
}