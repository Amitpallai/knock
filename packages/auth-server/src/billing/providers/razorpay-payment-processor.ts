import { prisma } from "database";
import {
  RAZORPAY_WEBHOOK_MAX_ATTEMPTS,
  recordRazorpayWebhookFailure,
} from "./razorpay-webhook-retry";
import type { Prisma } from "database";

type PaymentStatus =
  | "CREATED"
  | "AUTHORIZED"
  | "CAPTURED"
  | "FAILED";

type ProcessorDatabase = Pick<
  typeof prisma,
  "$transaction" | "billingWebhookEvent"
>;

const EVENT_STATUS: Record<string, PaymentStatus> = {
  "payment.authorized": "AUTHORIZED",
  "payment.captured": "CAPTURED",
  "payment.failed": "FAILED",
};

const ALLOWED_TRANSITIONS: Record<
  PaymentStatus,
  readonly PaymentStatus[]
> = {
  CREATED: ["AUTHORIZED", "FAILED", "CAPTURED"],
  AUTHORIZED: ["FAILED", "CAPTURED"],
  FAILED: ["CAPTURED"],
  CAPTURED: [],
};

export class RazorpayPaymentProcessingError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "UNSUPPORTED_EVENT"
      | "PROCESSING_FAILED"
      | "CONFLICT",
  ) {
    super(message);
    this.name = "RazorpayPaymentProcessingError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function optionalString(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== "string") return undefined;

  const normalized = value.trim();

  if (!normalized || normalized.length > maxLength) {
    return undefined;
  }

  return normalized;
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

export async function processRazorpayPaymentWebhook(
  input: {
    eventRecordId: string;
  },
  dependencies: {
    db?: ProcessorDatabase;
  } = {},
) {
  const eventRecordId = input.eventRecordId?.trim();

  if (!eventRecordId || eventRecordId.length > 255) {
    throw new RazorpayPaymentProcessingError(
      "Invalid webhook event record ID.",
      "INVALID_INPUT",
    );
  }

  const db = dependencies.db ?? prisma;

  try {
    return await db.$transaction(async (tx) => {
      // First serialize processing of this webhook event.
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${eventRecordId}, 0)
        )
      `;

      const event = await tx.billingWebhookEvent.findUnique({
        where: { id: eventRecordId },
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
        throw new RazorpayPaymentProcessingError(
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
        throw new RazorpayPaymentProcessingError(
          "This event is not handled by the payment processor.",
          "UNSUPPORTED_EVENT",
        );
      }

      const payload = event.payload;

      if (!isRecord(payload) || !isRecord(payload.payment)) {
        throw new RazorpayPaymentProcessingError(
          "Payment webhook payload is invalid.",
          "PROCESSING_FAILED",
        );
      }

      const paymentEntity = payload.payment.entity;

      if (!isRecord(paymentEntity)) {
        throw new RazorpayPaymentProcessingError(
          "Payment entity is missing.",
          "PROCESSING_FAILED",
        );
      }

      const paymentId = optionalString(paymentEntity.id, 255);
      const providerSubscriptionId = optionalString(
        paymentEntity.subscription_id,
        255,
      );

      if (!paymentId || !providerSubscriptionId) {
        throw new RazorpayPaymentProcessingError(
          "Payment or subscription identifier is missing.",
          "PROCESSING_FAILED",
        );
      }

      // Serialize separate webhook events concerning the same payment.
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`razorpay-payment:${paymentId}`}, 0)
        )
      `;

      const amount = paymentEntity.amount;
      const currency = paymentEntity.currency;

      if (
        typeof amount !== "number" ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        typeof currency !== "string" ||
        !/^[A-Z]{3}$/.test(currency)
      ) {
        throw new RazorpayPaymentProcessingError(
          "Payment amount or currency is invalid.",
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
            workspaceId: true,
          },
        });

      if (!localSubscription) {
        throw new RazorpayPaymentProcessingError(
          "Matching local subscription was not found.",
          "NOT_FOUND",
        );
      }

      const existingPayment = await tx.billingPayment.findUnique({
        where: {
          razorpayPaymentId: paymentId,
        },
        select: {
          id: true,
          workspaceId: true,
          subscriptionId: true,
          amountPaise: true,
          currency: true,
          status: true,
        },
      });

      if (
        existingPayment &&
        (
          existingPayment.workspaceId !== localSubscription.workspaceId ||
          existingPayment.subscriptionId !== localSubscription.id
        )
      ) {
        throw new RazorpayPaymentProcessingError(
          "Payment is already associated with a different subscription.",
          "CONFLICT",
        );
      }

      if (
        existingPayment &&
        (
          existingPayment.amountPaise !== amount ||
          existingPayment.currency !== currency
        )
      ) {
        throw new RazorpayPaymentProcessingError(
          "Payment amount or currency conflicts with the existing record.",
          "CONFLICT",
        );
      }

      const orderId = optionalString(paymentEntity.order_id, 255);
      const method = optionalString(paymentEntity.method, 64);
      const failureCode = optionalString(paymentEntity.error_code, 128);
      const failureDescription = optionalString(
        paymentEntity.error_description,
        500,
      );

      const currentStatus = existingPayment
        ? existingPayment.status as PaymentStatus
        : "CREATED";

      const transitionAllowed =
        !existingPayment ||
        currentStatus === targetStatus ||
        ALLOWED_TRANSITIONS[currentStatus]?.includes(targetStatus) === true;

      if (!existingPayment) {
        const createData: Prisma.BillingPaymentUncheckedCreateInput = {
          workspaceId: localSubscription.workspaceId,
          subscriptionId: localSubscription.id,
          razorpayPaymentId: paymentId,
          razorpayOrderId: orderId ?? null,
          amountPaise: amount,
          currency,
          status: targetStatus,
          method: method ?? null,
          capturedAt:
            targetStatus === "CAPTURED"
              ? unixDate(paymentEntity.captured_at) ?? new Date()
              : null,
          failureCode:
            targetStatus === "FAILED" ? failureCode ?? null : null,
          failureDescription:
            targetStatus === "FAILED"
              ? failureDescription ?? null
              : null,
        };

        await tx.billingPayment.create({
          data: createData,
        });
      } else if (transitionAllowed) {
        const updateData: Prisma.BillingPaymentUncheckedUpdateInput = {
          status: targetStatus,
        };

        if (orderId) updateData.razorpayOrderId = orderId;
        if (method) updateData.method = method;

        if (targetStatus === "CAPTURED") {
          updateData.capturedAt =
            unixDate(paymentEntity.captured_at) ?? new Date();
          updateData.failureCode = null;
          updateData.failureDescription = null;
        }

        if (targetStatus === "FAILED") {
          updateData.failureCode = failureCode ?? null;
          updateData.failureDescription =
            failureDescription ?? null;
        }

        await tx.billingPayment.update({
          where: { id: existingPayment.id },
          data: updateData,
        });
      }

      // Payment update and webhook completion are atomic.
      await tx.billingWebhookEvent.update({
        where: { id: event.id },
        data: {
          processedAt: new Date(),
          processingAttempts: { increment: 1 },
          lastAttemptAt: new Date(),
          nextAttemptAt: null,
          deadLetteredAt: null,
          lastError: null,
        },
      });

      return {
        processed: true as const,
        duplicate: false as const,
        paymentCreated: !existingPayment,
        paymentUpdated: Boolean(existingPayment && transitionAllowed),
        paymentStatus: transitionAllowed ? targetStatus : currentStatus,
      };
    });
  } catch (error) {
    if (
      error instanceof RazorpayPaymentProcessingError &&
      error.code === "UNSUPPORTED_EVENT"
    ) {
      throw error;
    }

    const failureCode =
      error instanceof RazorpayPaymentProcessingError
        ? error.code
        : "PROCESSING_FAILED";

    // Store only a sanitized error code, never provider payloads or secrets.
    try {
      await recordRazorpayWebhookFailure(
        db,
        eventRecordId,
        failureCode,
      );
    } catch {
      // Preserve the original processing failure.
    }

    throw new RazorpayPaymentProcessingError(
      "Unable to process the Razorpay payment webhook.",
      failureCode === "CONFLICT" ? "CONFLICT" : "PROCESSING_FAILED",
    );
  }
}
