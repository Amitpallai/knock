import { prisma } from "database";
import {
  RAZORPAY_WEBHOOK_MAX_ATTEMPTS,
  recordRazorpayWebhookFailure,
} from "./razorpay-webhook-retry";

type RefundStatus = "PENDING" | "PROCESSED" | "FAILED";

type ProcessorDatabase = Pick<
  typeof prisma,
  "$transaction" | "billingWebhookEvent"
>;

const EVENT_STATUS: Record<string, RefundStatus> = {
  "refund.created": "PENDING",
  "refund.processed": "PROCESSED",
  "refund.failed": "FAILED",
};

const STATUS_RANK: Record<RefundStatus, number> = {
  PENDING: 0,
  FAILED: 1,
  PROCESSED: 2,
};

export class RazorpayRefundProcessingError extends Error {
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
    this.name = "RazorpayRefundProcessingError";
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

function unixDate(value: unknown): Date | null {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    return null;
  }

  const date = new Date(value * 1000);

  return Number.isNaN(date.getTime()) ? null : date;
}

export async function processRazorpayRefundWebhook(
  input: { eventRecordId: string },
  dependencies: { db?: ProcessorDatabase } = {},
) {
  const eventRecordId = input.eventRecordId?.trim();

  if (!eventRecordId || eventRecordId.length > 255) {
    throw new RazorpayRefundProcessingError(
      "Invalid webhook event record ID.",
      "INVALID_INPUT",
    );
  }

  const db = dependencies.db ?? prisma;

  try {
    return await db.$transaction(async (tx) => {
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
        throw new RazorpayRefundProcessingError(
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
        throw new RazorpayRefundProcessingError(
          "This event is not handled by the refund processor.",
          "UNSUPPORTED_EVENT",
        );
      }

      if (!isRecord(event.payload) || !isRecord(event.payload.refund)) {
        throw new RazorpayRefundProcessingError(
          "Refund webhook payload is invalid.",
          "PROCESSING_FAILED",
        );
      }

      const refundEntity = event.payload.refund.entity;

      if (!isRecord(refundEntity)) {
        throw new RazorpayRefundProcessingError(
          "Refund entity is missing.",
          "PROCESSING_FAILED",
        );
      }

      const refundId = optionalString(refundEntity.id, 255);
      const paymentProviderId = optionalString(
        refundEntity.payment_id,
        255,
      );
      const amount = refundEntity.amount;
      const currency = refundEntity.currency;
      const providerStatus = refundEntity.status;

      if (
        !refundId ||
        !paymentProviderId ||
        typeof amount !== "number" ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        typeof currency !== "string" ||
        !/^[A-Z]{3}$/.test(currency)
      ) {
        throw new RazorpayRefundProcessingError(
          "Refund identifiers, amount, or currency are invalid.",
          "PROCESSING_FAILED",
        );
      }

      const expectedProviderStatus = {
        PENDING: "pending",
        PROCESSED: "processed",
        FAILED: "failed",
      }[targetStatus];

      if (providerStatus !== expectedProviderStatus) {
        throw new RazorpayRefundProcessingError(
          "Refund status does not match its webhook event.",
          "PROCESSING_FAILED",
        );
      }

      // Serialize all refund events for the same Razorpay payment.
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`razorpay-payment:${paymentProviderId}`}, 0)
        )
      `;

      const payment = await tx.billingPayment.findUnique({
        where: { razorpayPaymentId: paymentProviderId },
        select: {
          id: true,
          workspaceId: true,
          amountPaise: true,
          currency: true,
          amountRefundedPaise: true,
          status: true,
        },
      });

      if (!payment) {
        throw new RazorpayRefundProcessingError(
          "Matching local payment was not found.",
          "NOT_FOUND",
        );
      }

      if (
        payment.status !== "CAPTURED" &&
        payment.status !== "REFUNDED"
      ) {
        throw new RazorpayRefundProcessingError(
          "Refund cannot be associated with a payment that is not captured.",
          "CONFLICT",
        );
      }

      if (
        payment.currency !== currency ||
        amount > payment.amountPaise
      ) {
        throw new RazorpayRefundProcessingError(
          "Refund amount or currency conflicts with the payment.",
          "CONFLICT",
        );
      }

      const localRefundId = isRecord(refundEntity.notes)
        ? optionalString(refundEntity.notes.knock_refund_id, 255)
        : undefined;

      let existingRefund = await tx.billingRefund.findUnique({
        where: { razorpayRefundId: refundId },
        select: {
          id: true,
          workspaceId: true,
          paymentId: true,
          amountPaise: true,
          currency: true,
          status: true,
          processedAt: true,
          razorpayRefundId: true,
          requestState: true,
        },
      });

      if (localRefundId) {
        const reservedRefund = await tx.billingRefund.findUnique({
          where: { id: localRefundId },
          select: {
            id: true,
            workspaceId: true,
            paymentId: true,
            amountPaise: true,
            currency: true,
            status: true,
            processedAt: true,
            razorpayRefundId: true,
            requestState: true,
          },
        });

        if (
          reservedRefund &&
          existingRefund &&
          reservedRefund.id !== existingRefund.id
        ) {
          throw new RazorpayRefundProcessingError(
            "Provider refund ID and reservation reference identify different refunds.",
            "CONFLICT",
          );
        }

        if (reservedRefund) {
          existingRefund = reservedRefund;
        }
      }

      if (
        existingRefund &&
        (
          existingRefund.workspaceId !== payment.workspaceId ||
          existingRefund.paymentId !== payment.id ||
          existingRefund.amountPaise !== amount ||
          existingRefund.currency !== currency ||
          (
            existingRefund.razorpayRefundId != null &&
            existingRefund.razorpayRefundId !== refundId
          )
        )
      ) {
        throw new RazorpayRefundProcessingError(
          "Refund is already associated with conflicting payment data.",
          "CONFLICT",
        );
      }

      const currentStatus = existingRefund
        ? existingRefund.status as RefundStatus
        : null;

      // Processed is the strongest state. A late failed/created
      // notification must never reverse a completed refund.
      const transitionAllowed =
        currentStatus === null ||
        STATUS_RANK[targetStatus] > STATUS_RANK[currentStatus];

      let resultingStatus = currentStatus ?? targetStatus;

      if (!existingRefund) {
        await tx.billingRefund.create({
          data: {
            workspaceId: payment.workspaceId,
            paymentId: payment.id,
            razorpayRefundId: refundId,
            requestState: "ACCEPTED",
            amountPaise: amount,
            currency,
            status: targetStatus,
            providerCreatedAt: unixDate(refundEntity.created_at),
            processedAt:
              targetStatus === "PROCESSED"
                ? unixDate(refundEntity.processed_at) ?? new Date()
                : null,
          },
        });
      } else if (transitionAllowed) {
        resultingStatus = targetStatus;
      }

      if (existingRefund) {
        await tx.billingRefund.update({
          where: { id: existingRefund.id },
          data: {
            razorpayRefundId: refundId,
            requestState: "ACCEPTED",
            ...(transitionAllowed
              ? {
                  status: targetStatus,
                  processedAt:
                    targetStatus === "PROCESSED"
                      ? unixDate(refundEntity.processed_at) ?? new Date()
                      : null,
                }
              : {}),
          },
        });
      }

      // Recalculate from persisted processed refunds. Never increment
      // the previous aggregate based on a webhook delivery.
      const processedRefunds = await tx.billingRefund.findMany({
        where: {
          paymentId: payment.id,
          status: "PROCESSED",
        },
        select: { amountPaise: true },
      });

      const totalRefunded = processedRefunds.reduce(
        (total, refund) => total + refund.amountPaise,
        0,
      );

      if (
        !Number.isSafeInteger(totalRefunded) ||
        totalRefunded > payment.amountPaise
      ) {
        throw new RazorpayRefundProcessingError(
          "Processed refunds exceed the captured payment amount.",
          "CONFLICT",
        );
      }

      await tx.billingPayment.update({
        where: { id: payment.id },
        data: {
          amountRefundedPaise: totalRefunded,
          ...(totalRefunded === payment.amountPaise
            ? { status: "REFUNDED" }
            : {}),
        },
      });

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
        refundCreated: !existingRefund,
        refundUpdated: Boolean(existingRefund && transitionAllowed),
        refundStatus: resultingStatus,
        amountRefundedPaise: totalRefunded,
        paymentFullyRefunded: totalRefunded === payment.amountPaise,
      };
    });
  } catch (error) {
    if (
      error instanceof RazorpayRefundProcessingError &&
      error.code === "UNSUPPORTED_EVENT"
    ) {
      throw error;
    }

    const failureCode =
      error instanceof RazorpayRefundProcessingError
        ? error.code
        : "PROCESSING_FAILED";

    try {
      await recordRazorpayWebhookFailure(
        db,
        eventRecordId,
        failureCode,
      );
    } catch {
      // Preserve the original processing failure.
    }

    throw new RazorpayRefundProcessingError(
      "Unable to process the Razorpay refund webhook.",
      failureCode === "CONFLICT" ? "CONFLICT" : "PROCESSING_FAILED",
    );
  }
}