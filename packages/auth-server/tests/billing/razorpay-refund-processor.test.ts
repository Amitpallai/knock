import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    billingWebhookEvent: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    billingPayment: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    billingRefund: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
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
  processRazorpayRefundWebhook,
} from "../../src/billing/providers/razorpay-refund-processor";

const event = {
  id: "event_refund_123",
  eventType: "refund.created",
  payload: {
    refund: {
      entity: {
        id: "rfnd_provider_123",
        payment_id: "pay_provider_123",
        amount: 20000,
        currency: "INR",
        status: "pending",
        created_at: 1795300000,
      },
    },
  },
  processedAt: null,
  processingAttempts: 0,
  nextAttemptAt: null,
  deadLetteredAt: null,
};

const localPayment = {
  id: "local_payment_123",
  workspaceId: "workspace_123",
  amountPaise: 49900,
  currency: "INR",
  amountRefundedPaise: 0,
  status: "CAPTURED",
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
  mocks.tx.billingWebhookEvent.update.mockResolvedValue({
    id: event.id,
  });

  mocks.tx.billingPayment.findUnique.mockResolvedValue(localPayment);
  mocks.tx.billingPayment.update.mockResolvedValue({
    id: localPayment.id,
  });

  mocks.tx.billingRefund.findUnique.mockResolvedValue(null);
  mocks.tx.billingRefund.create.mockResolvedValue({
    id: "local_refund_123",
  });
  mocks.tx.billingRefund.update.mockResolvedValue({
    id: "local_refund_123",
  });
  mocks.tx.billingRefund.findMany.mockResolvedValue([]);

  mocks.prisma.billingWebhookEvent.update.mockResolvedValue({
    id: event.id,
  });
}

describe("processRazorpayRefundWebhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureTransaction();
  });

  it("rejects invalid event IDs before starting a transaction", async () => {
    await expect(
      processRazorpayRefundWebhook(
        { eventRecordId: " " },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("acquires event and payment advisory locks", async () => {
    await processRazorpayRefundWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(mocks.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(mocks.tx.billingWebhookEvent.findUnique).toHaveBeenCalledOnce();
  });

  it("creates a pending refund without increasing the refunded aggregate", async () => {
    const result = await processRazorpayRefundWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      processed: true,
      duplicate: false,
      refundCreated: true,
      refundUpdated: false,
      refundStatus: "PENDING",
      amountRefundedPaise: 0,
      paymentFullyRefunded: false,
    });

    expect(mocks.tx.billingRefund.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: "workspace_123",
        paymentId: "local_payment_123",
        razorpayRefundId: "rfnd_provider_123",
        amountPaise: 20000,
        currency: "INR",
        status: "PENDING",
        processedAt: null,
      }),
    });

    expect(mocks.tx.billingPayment.update).toHaveBeenCalledWith({
      where: { id: "local_payment_123" },
      data: { amountRefundedPaise: 0 },
    });
  });

  it("links a webhook to its local reservation using the refund note", async () => {
    const reservedRefund = {
      id: "local_refund_123",
      workspaceId: "workspace_123",
      paymentId: "local_payment_123",
      amountPaise: 20000,
      currency: "INR",
      status: "PENDING",
      processedAt: null,
      razorpayRefundId: null,
      requestState: "SUBMITTING",
    };

    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      payload: {
        refund: {
          entity: {
            ...event.payload.refund.entity,
            notes: {
              knock_refund_id: "local_refund_123",
            },
          },
        },
      },
    });

    mocks.tx.billingRefund.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(reservedRefund);

    const result = await processRazorpayRefundWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      processed: true,
      refundCreated: false,
      refundStatus: "PENDING",
    });

    expect(mocks.tx.billingRefund.create).not.toHaveBeenCalled();
    expect(mocks.tx.billingRefund.update).toHaveBeenCalledWith({
      where: { id: "local_refund_123" },
      data: {
        razorpayRefundId: "rfnd_provider_123",
        requestState: "ACCEPTED",
      },
    });
  });
  it("records a processed partial refund in the payment aggregate", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "refund.processed",
      payload: {
        refund: {
          entity: {
            ...event.payload.refund.entity,
            status: "processed",
          },
        },
      },
    });

    mocks.tx.billingRefund.findMany.mockResolvedValue([
      { amountPaise: 20000 },
    ]);

    const result = await processRazorpayRefundWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      refundStatus: "PROCESSED",
      amountRefundedPaise: 20000,
      paymentFullyRefunded: false,
    });

    expect(mocks.tx.billingRefund.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: "PROCESSED",
        processedAt: expect.any(Date),
      }),
    });

    expect(mocks.tx.billingPayment.update).toHaveBeenCalledWith({
      where: { id: "local_payment_123" },
      data: { amountRefundedPaise: 20000 },
    });
  });

  it("marks the payment REFUNDED when processed refunds equal its full amount", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "refund.processed",
      payload: {
        refund: {
          entity: {
            ...event.payload.refund.entity,
            amount: 49900,
            status: "processed",
          },
        },
      },
    });

    mocks.tx.billingRefund.findMany.mockResolvedValue([
      { amountPaise: 49900 },
    ]);

    const result = await processRazorpayRefundWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      amountRefundedPaise: 49900,
      paymentFullyRefunded: true,
    });

    expect(mocks.tx.billingPayment.update).toHaveBeenCalledWith({
      where: { id: "local_payment_123" },
      data: {
        amountRefundedPaise: 49900,
        status: "REFUNDED",
      },
    });
  });

  it("upgrades an existing pending refund to processed", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "refund.processed",
      payload: {
        refund: {
          entity: {
            ...event.payload.refund.entity,
            status: "processed",
          },
        },
      },
    });

    mocks.tx.billingRefund.findUnique.mockResolvedValue({
      id: "local_refund_123",
      workspaceId: "workspace_123",
      paymentId: "local_payment_123",
      amountPaise: 20000,
      currency: "INR",
      status: "PENDING",
      processedAt: null,
    });

    mocks.tx.billingRefund.findMany.mockResolvedValue([
      { amountPaise: 20000 },
    ]);

    const result = await processRazorpayRefundWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      refundCreated: false,
      refundUpdated: true,
      refundStatus: "PROCESSED",
    });

    expect(mocks.tx.billingRefund.update).toHaveBeenCalledWith({
      where: { id: "local_refund_123" },
      data: {
        razorpayRefundId: "rfnd_provider_123",
        requestState: "ACCEPTED",
        status: "PROCESSED",
        processedAt: expect.any(Date),
      },
    });
  });

  it("does not downgrade a processed refund after a late failed event", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "refund.failed",
      payload: {
        refund: {
          entity: {
            ...event.payload.refund.entity,
            status: "failed",
          },
        },
      },
    });

    mocks.tx.billingRefund.findUnique.mockResolvedValue({
      id: "local_refund_123",
      workspaceId: "workspace_123",
      paymentId: "local_payment_123",
      amountPaise: 20000,
      currency: "INR",
      status: "PROCESSED",
      processedAt: new Date("2026-11-22T10:00:00.000Z"),
    });

    mocks.tx.billingRefund.findMany.mockResolvedValue([
      { amountPaise: 20000 },
    ]);

    const result = await processRazorpayRefundWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      refundUpdated: false,
      refundStatus: "PROCESSED",
      amountRefundedPaise: 20000,
    });

    expect(mocks.tx.billingRefund.update).toHaveBeenCalledOnce();
    expect(mocks.tx.billingRefund.update).toHaveBeenCalledWith({
      where: { id: "local_refund_123" },
      data: {
        razorpayRefundId: "rfnd_provider_123",
        requestState: "ACCEPTED",
      },
    });
  });

  it("does not process an event that is already processed", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      processedAt: new Date("2026-11-22T10:00:00.000Z"),
    });

    const result = await processRazorpayRefundWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toEqual({
      processed: false,
      duplicate: true,
    });

    expect(mocks.tx.billingRefund.create).not.toHaveBeenCalled();
    expect(mocks.tx.billingRefund.update).not.toHaveBeenCalled();
    expect(mocks.tx.billingPayment.update).not.toHaveBeenCalled();
  });

  it("rejects a refund associated with conflicting payment data", async () => {
    mocks.tx.billingRefund.findUnique.mockResolvedValue({
      id: "local_refund_123",
      workspaceId: "another_workspace",
      paymentId: "another_payment",
      amountPaise: 20000,
      currency: "INR",
      status: "PENDING",
      processedAt: null,
    });

    await expect(
      processRazorpayRefundWebhook(
        { eventRecordId: event.id },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "CONFLICT",
    });

    expect(mocks.tx.billingRefund.update).not.toHaveBeenCalled();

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

  it("rejects a missing local payment", async () => {
    mocks.tx.billingPayment.findUnique.mockResolvedValue(null);

    await expect(
      processRazorpayRefundWebhook(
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

  it("rejects an over-refund before updating the payment aggregate", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "refund.processed",
      payload: {
        refund: {
          entity: {
            ...event.payload.refund.entity,
            amount: 49900,
            status: "processed",
          },
        },
      },
    });

    mocks.tx.billingRefund.findMany.mockResolvedValue([
      { amountPaise: 49900 },
      { amountPaise: 100 },
    ]);

    await expect(
      processRazorpayRefundWebhook(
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

  it("rejects unsupported events without recording a processing attempt", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "refund.speed_changed",
    });

    await expect(
      processRazorpayRefundWebhook(
        { eventRecordId: event.id },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_EVENT",
    });

    expect(mocks.prisma.billingWebhookEvent.update).not.toHaveBeenCalled();
    expect(mocks.tx.billingRefund.create).not.toHaveBeenCalled();
  });
});