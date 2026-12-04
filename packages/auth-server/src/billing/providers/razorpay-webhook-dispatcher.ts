import { prisma } from "database";
import {
  processRazorpaySubscriptionWebhook,
} from "./razorpay-subscription-processor";
import {
  processRazorpayPaymentWebhook,
} from "./razorpay-payment-processor";
import {
  processRazorpayRefundWebhook,
} from "./razorpay-refund-processor";

type DispatcherDatabase = Pick<typeof prisma, "billingWebhookEvent">;

const SUBSCRIPTION_EVENTS = new Set([
  "subscription.authenticated",
  "subscription.activated",
  "subscription.pending",
  "subscription.halted",
  "subscription.cancelled",
  "subscription.completed",
]);

const PAYMENT_EVENTS = new Set([
  "payment.authorized",
  "payment.captured",
  "payment.failed",
]);

const REFUND_EVENTS = new Set([
  "refund.created",
  "refund.processed",
  "refund.failed",
]);

export class RazorpayWebhookDispatchError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "NOT_FOUND",
  ) {
    super(message);
    this.name = "RazorpayWebhookDispatchError";
  }
}

export async function dispatchRazorpayBillingWebhook(
  input: { eventRecordId: string },
  dependencies: {
    db?: DispatcherDatabase;
    processSubscriptionEvent?: typeof processRazorpaySubscriptionWebhook;
    processPaymentEvent?: typeof processRazorpayPaymentWebhook;
    processRefundEvent?: typeof processRazorpayRefundWebhook;
  } = {},
) {
  const eventRecordId = input.eventRecordId?.trim();

  if (!eventRecordId || eventRecordId.length > 255) {
    throw new RazorpayWebhookDispatchError(
      "Invalid webhook event record ID.",
      "INVALID_INPUT",
    );
  }

  const db = dependencies.db ?? prisma;
  const event = await db.billingWebhookEvent.findUnique({
    where: { id: eventRecordId },
    select: { id: true, eventType: true, processedAt: true },
  });

  if (!event) {
    throw new RazorpayWebhookDispatchError(
      "Webhook event record was not found.",
      "NOT_FOUND",
    );
  }

  if (event.processedAt !== null) {
    return {
      routed: false as const,
      processed: false as const,
      duplicate: true as const,
      deferred: false as const,
    };
  }

  if (SUBSCRIPTION_EVENTS.has(event.eventType)) {
    const processor =
      dependencies.processSubscriptionEvent ??
      processRazorpaySubscriptionWebhook;

    const result = await processor({ eventRecordId: event.id });

    return {
      routed: true as const,
      eventType: event.eventType,
      ...result,
    };
  }

  if (PAYMENT_EVENTS.has(event.eventType)) {
    const processor =
      dependencies.processPaymentEvent ??
      processRazorpayPaymentWebhook;

    const result = await processor({ eventRecordId: event.id });

    return {
      routed: true as const,
      eventType: event.eventType,
      ...result,
    };
  }

  if (REFUND_EVENTS.has(event.eventType)) {
    const processor =
      dependencies.processRefundEvent ??
      processRazorpayRefundWebhook;

    const result = await processor({ eventRecordId: event.id });

    return {
      routed: true as const,
      eventType: event.eventType,
      ...result,
    };
  }

  return {
    routed: false as const,
    processed: false as const,
    duplicate: false as const,
    deferred: true as const,
    reason: "NO_PROCESSOR_REGISTERED" as const,
    eventType: event.eventType,
  };
}