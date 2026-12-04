import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    billingWebhookEvent: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    billingSubscription: {
      findUnique: vi.fn(),
    },
    billingPayment: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };

  const prisma = {
    $transaction: vi.fn(),
    billingWebhookEvent: {
      update: vi.fn(),
    },
  };

  return { tx, prisma };
});

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

import {
  processRazorpayPaymentWebhook,
} from "../../src/billing/providers/razorpay-payment-processor";

const event = {
  id: "event_payment_123",
  eventType: "payment.captured",
  payload: {
    payment: {
      entity: {
        id: "pay_provider_123",
        subscription_id: "sub_provider_123",
        order_id: "order_provider_123",
        amount: 49900,
        currency: "INR",
        method: "card",
        created_at: 1795300000,
        captured_at: 1795300500,
      },
    },
  },
  processedAt: null,
  processingAttempts: 0,
  nextAttemptAt: null,
  deadLetteredAt: null,
};

const localSubscription = {
  id: "local_subscription_123",
  workspaceId: "workspace_123",
};

const dependencies = {
  db: mocks.prisma as never,
};

function configureTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );

  mocks.tx.$queryRaw.mockResolvedValue([]);
  mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue(event);
  mocks.tx.billingWebhookEvent.update.mockResolvedValue({ id: event.id });

  mocks.tx.billingSubscription.findUnique.mockResolvedValue(
    localSubscription,
  );

  mocks.tx.billingPayment.findUnique.mockResolvedValue(null);
  mocks.tx.billingPayment.create.mockResolvedValue({
    id: "local_payment_123",
  });
  mocks.tx.billingPayment.update.mockResolvedValue({
    id: "local_payment_123",
  });

  mocks.prisma.billingWebhookEvent.update.mockResolvedValue({
    id: event.id,
  });
}

describe("processRazorpayPaymentWebhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureTransaction();
  });

  it("rejects invalid event record IDs before starting a transaction", async () => {
    await expect(
      processRazorpayPaymentWebhook(
        { eventRecordId: " " },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("acquires event and payment advisory locks before processing", async () => {
    await processRazorpayPaymentWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(mocks.tx.billingWebhookEvent.findUnique).toHaveBeenCalledOnce();
  });

  it("creates a captured payment and marks its event processed atomically", async () => {
    const result = await processRazorpayPaymentWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      processed: true,
      duplicate: false,
      paymentCreated: true,
      paymentUpdated: false,
      paymentStatus: "CAPTURED",
    });

    expect(mocks.tx.billingPayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: "workspace_123",
        subscriptionId: "local_subscription_123",
        razorpayPaymentId: "pay_provider_123",
        razorpayOrderId: "order_provider_123",
        amountPaise: 49900,
        currency: "INR",
        status: "CAPTURED",
        method: "card",
        capturedAt: new Date(1795300500 * 1000),
      }),
    });

    expect(mocks.tx.billingWebhookEvent.update).toHaveBeenCalledWith({
      where: { id: event.id },
      data: {
        processedAt: expect.any(Date),
        processingAttempts: { increment: 1 },
        lastAttemptAt: expect.any(Date),
        nextAttemptAt: null,
        deadLetteredAt: null,
        lastError: null,
      },
    });

    expect(mocks.prisma.billingWebhookEvent.update).not.toHaveBeenCalled();
  });

  it("updates an existing authorized payment when it is captured", async () => {
    mocks.tx.billingPayment.findUnique.mockResolvedValue({
      id: "local_payment_123",
      workspaceId: "workspace_123",
      subscriptionId: "local_subscription_123",
      amountPaise: 49900,
      currency: "INR",
      status: "AUTHORIZED",
    });

    const result = await processRazorpayPaymentWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      paymentCreated: false,
      paymentUpdated: true,
      paymentStatus: "CAPTURED",
    });

    expect(mocks.tx.billingPayment.update).toHaveBeenCalledWith({
      where: { id: "local_payment_123" },
      data: expect.objectContaining({
        status: "CAPTURED",
        capturedAt: new Date(1795300500 * 1000),
        failureCode: null,
        failureDescription: null,
      }),
    });

    expect(mocks.tx.billingPayment.create).not.toHaveBeenCalled();
  });

  it("allows a previously failed payment to become captured", async () => {
    mocks.tx.billingPayment.findUnique.mockResolvedValue({
      id: "local_payment_123",
      workspaceId: "workspace_123",
      subscriptionId: "local_subscription_123",
      amountPaise: 49900,
      currency: "INR",
      status: "FAILED",
    });

    const result = await processRazorpayPaymentWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      paymentUpdated: true,
      paymentStatus: "CAPTURED",
    });

    expect(mocks.tx.billingPayment.update).toHaveBeenCalledOnce();
  });

  it("does not downgrade a captured payment when a late failed event arrives", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "payment.failed",
      payload: {
        payment: {
          entity: {
            ...event.payload.payment.entity,
            error_code: "PAYMENT_FAILED",
          },
        },
      },
    });

    mocks.tx.billingPayment.findUnique.mockResolvedValue({
      id: "local_payment_123",
      workspaceId: "workspace_123",
      subscriptionId: "local_subscription_123",
      amountPaise: 49900,
      currency: "INR",
      status: "CAPTURED",
    });

    const result = await processRazorpayPaymentWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      processed: true,
      paymentCreated: false,
      paymentUpdated: false,
      paymentStatus: "CAPTURED",
    });

    expect(mocks.tx.billingPayment.update).not.toHaveBeenCalled();
    expect(mocks.tx.billingWebhookEvent.update).toHaveBeenCalledOnce();
  });

  it("does not process an event that is already processed", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      processedAt: new Date("2026-11-22T10:00:00.000Z"),
    });

    const result = await processRazorpayPaymentWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toEqual({
      processed: false,
      duplicate: true,
    });

    expect(mocks.tx.billingPayment.create).not.toHaveBeenCalled();
    expect(mocks.tx.billingPayment.update).not.toHaveBeenCalled();
    expect(mocks.tx.billingWebhookEvent.update).not.toHaveBeenCalled();
  });

  it("rejects a payment already associated with another subscription", async () => {
    mocks.tx.billingPayment.findUnique.mockResolvedValue({
      id: "local_payment_123",
      workspaceId: "another_workspace",
      subscriptionId: "another_subscription",
      amountPaise: 49900,
      currency: "INR",
      status: "AUTHORIZED",
    });

    await expect(
      processRazorpayPaymentWebhook(
        { eventRecordId: event.id },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(mocks.tx.billingPayment.update).not.toHaveBeenCalled();
    expect(mocks.tx.billingWebhookEvent.update).toHaveBeenCalledWith({
      where: { id: event.id },
      data: expect.objectContaining({
        processingAttempts: 1,
        lastAttemptAt: expect.any(Date),
        nextAttemptAt: expect.any(Date),
        deadLetteredAt: null,
        lastError: "CONFLICT",
      }),
    });
  });

  it("rejects an amount or currency conflict with the existing payment", async () => {
    mocks.tx.billingPayment.findUnique.mockResolvedValue({
      id: "local_payment_123",
      workspaceId: "workspace_123",
      subscriptionId: "local_subscription_123",
      amountPaise: 50000,
      currency: "INR",
      status: "AUTHORIZED",
    });

    await expect(
      processRazorpayPaymentWebhook(
        { eventRecordId: event.id },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(mocks.tx.billingPayment.update).not.toHaveBeenCalled();
  });

  it("records a sanitized failure when the local subscription is missing", async () => {
    mocks.tx.billingSubscription.findUnique.mockResolvedValue(null);

    await expect(
      processRazorpayPaymentWebhook(
        { eventRecordId: event.id },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "PROCESSING_FAILED",
    });

    expect(mocks.tx.billingWebhookEvent.update).toHaveBeenCalledWith({
      where: { id: event.id },
      data: expect.objectContaining({
        processingAttempts: 1,
        lastAttemptAt: expect.any(Date),
        nextAttemptAt: expect.any(Date),
        deadLetteredAt: null,
        lastError: "NOT_FOUND",
      }),
    });
  });

  it("rejects unsupported events without recording a processing attempt", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "payment.refunded",
    });

    await expect(
      processRazorpayPaymentWebhook(
        { eventRecordId: event.id },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_EVENT",
    });

    expect(mocks.prisma.billingWebhookEvent.update).not.toHaveBeenCalled();
    expect(mocks.tx.billingPayment.create).not.toHaveBeenCalled();
  });
});
