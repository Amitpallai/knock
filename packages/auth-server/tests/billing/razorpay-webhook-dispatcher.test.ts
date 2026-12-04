import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    billingWebhookEvent: {
      findUnique: mocks.findUnique,
    },
  },
}));

import {
  dispatchRazorpayBillingWebhook,
} from "../../src/billing/providers/razorpay-webhook-dispatcher";

const dependencies = {
  db: {
    billingWebhookEvent: {
      findUnique: mocks.findUnique,
    },
  } as never,
};

describe("dispatchRazorpayBillingWebhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findUnique.mockResolvedValue({
      id: "event_123",
      eventType: "subscription.activated",
      processedAt: null,
    });
  });

  it("routes subscription events to the subscription processor", async () => {
    const processor = vi.fn().mockResolvedValue({
      processed: true,
      duplicate: false,
      subscriptionUpdated: true,
      subscriptionStatus: "ACTIVE",
    });

    const result = await dispatchRazorpayBillingWebhook(
      { eventRecordId: "event_123" },
      {
        ...dependencies,
        processSubscriptionEvent: processor as never,
      },
    );

    expect(processor).toHaveBeenCalledWith({
      eventRecordId: "event_123",
    });

    expect(result).toMatchObject({
      routed: true,
      eventType: "subscription.activated",
      processed: true,
      subscriptionStatus: "ACTIVE",
    });
  });

  it("routes captured payment events to the payment processor", async () => {
    mocks.findUnique.mockResolvedValue({
      id: "event_payment_123",
      eventType: "payment.captured",
      processedAt: null,
    });

    const processor = vi.fn().mockResolvedValue({
      processed: true,
      duplicate: false,
      paymentCreated: true,
      paymentStatus: "CAPTURED",
    });

    const result = await dispatchRazorpayBillingWebhook(
      { eventRecordId: "event_payment_123" },
      {
        ...dependencies,
        processPaymentEvent: processor as never,
      },
    );

    expect(processor).toHaveBeenCalledWith({
      eventRecordId: "event_payment_123",
    });

    expect(result).toMatchObject({
      routed: true,
      eventType: "payment.captured",
      paymentStatus: "CAPTURED",
    });
  });

  it.each([
    "refund.created",
    "refund.processed",
    "refund.failed",
  ])("routes %s events to the refund processor", async (eventType) => {
    mocks.findUnique.mockResolvedValue({
      id: "event_refund_123",
      eventType,
      processedAt: null,
    });

    const processor = vi.fn().mockResolvedValue({
      processed: true,
      duplicate: false,
      refundStatus: "PROCESSED",
    });

    const result = await dispatchRazorpayBillingWebhook(
      { eventRecordId: "event_refund_123" },
      {
        ...dependencies,
        processRefundEvent: processor as never,
      },
    );

    expect(processor).toHaveBeenCalledWith({
      eventRecordId: "event_refund_123",
    });

    expect(result).toMatchObject({
      routed: true,
      eventType,
      processed: true,
      refundStatus: "PROCESSED",
    });
  });

  it("keeps payment.refunded deferred because it is not a refund entity event", async () => {
    mocks.findUnique.mockResolvedValue({
      id: "event_payment_refunded_123",
      eventType: "payment.refunded",
      processedAt: null,
    });

    const refundProcessor = vi.fn();

    const result = await dispatchRazorpayBillingWebhook(
      { eventRecordId: "event_payment_refunded_123" },
      {
        ...dependencies,
        processRefundEvent: refundProcessor as never,
      },
    );

    expect(result).toMatchObject({
      routed: false,
      processed: false,
      deferred: true,
      reason: "NO_PROCESSOR_REGISTERED",
      eventType: "payment.refunded",
    });

    expect(refundProcessor).not.toHaveBeenCalled();
  });

  it("defers unknown events without marking them processed", async () => {
    mocks.findUnique.mockResolvedValue({
      id: "event_future_123",
      eventType: "subscription.paused",
      processedAt: null,
    });

    const processor = vi.fn();

    const result = await dispatchRazorpayBillingWebhook(
      { eventRecordId: "event_future_123" },
      {
        ...dependencies,
        processSubscriptionEvent: processor as never,
      },
    );

    expect(result).toMatchObject({
      deferred: true,
      processed: false,
      reason: "NO_PROCESSOR_REGISTERED",
    });

    expect(processor).not.toHaveBeenCalled();
  });

  it("does not reprocess an event already marked processed", async () => {
    mocks.findUnique.mockResolvedValue({
      id: "event_done_123",
      eventType: "refund.processed",
      processedAt: new Date(),
    });

    const processor = vi.fn();

    const result = await dispatchRazorpayBillingWebhook(
      { eventRecordId: "event_done_123" },
      {
        ...dependencies,
        processRefundEvent: processor as never,
      },
    );

    expect(result).toEqual({
      routed: false,
      processed: false,
      duplicate: true,
      deferred: false,
    });

    expect(processor).not.toHaveBeenCalled();
  });

  it("rejects invalid event record IDs", async () => {
    await expect(
      dispatchRazorpayBillingWebhook(
        { eventRecordId: " " },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("rejects missing persisted events", async () => {
    mocks.findUnique.mockResolvedValue(null);

    await expect(
      dispatchRazorpayBillingWebhook(
        { eventRecordId: "missing_event" },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("propagates processor failures so callers can retry", async () => {
    mocks.findUnique.mockResolvedValue({
      id: "event_retry_123",
      eventType: "refund.processed",
      processedAt: null,
    });

    const processor = vi.fn().mockRejectedValue(
      new Error("PROCESSING_FAILED"),
    );

    await expect(
      dispatchRazorpayBillingWebhook(
        { eventRecordId: "event_retry_123" },
        {
          ...dependencies,
          processRefundEvent: processor as never,
        },
      ),
    ).rejects.toThrow("PROCESSING_FAILED");

    expect(processor).toHaveBeenCalledOnce();
  });
});