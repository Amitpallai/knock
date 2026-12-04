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
  processRazorpaySubscriptionWebhook,
} from "../../src/billing/providers/razorpay-subscription-processor";

const event = {
  id: "event_local_123",
  eventType: "subscription.activated",
  payload: {
    created_at: 1795305600,
    subscription: {
      entity: {
        id: "sub_provider_123",
        customer_id: "cus_provider_123",
        current_start: 1795305600,
        current_end: 1797984000,
        charge_at: 1797984000,
      },
    },
  },
  processedAt: null,
  processingAttempts: 0,
  nextAttemptAt: null,
  deadLetteredAt: null,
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

  mocks.tx.billingSubscription.findUnique.mockResolvedValue({
    id: "local_subscription_123",
    status: "CREATED",
    lastProviderEventAt: null,
  });

  mocks.tx.billingSubscription.update.mockResolvedValue({
    id: "local_subscription_123",
    status: "ACTIVE",
  });

  mocks.prisma.billingWebhookEvent.update.mockResolvedValue({
    id: event.id,
  });
}

describe("processRazorpaySubscriptionWebhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureTransaction();
  });

  it("rejects invalid event record IDs before starting a transaction", async () => {
    await expect(
      processRazorpaySubscriptionWebhook(
        { eventRecordId: " " },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("acquires an advisory lock before reading the event", async () => {
    await processRazorpaySubscriptionWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(mocks.tx.$queryRaw).toHaveBeenCalledOnce();
    expect(
      mocks.tx.billingWebhookEvent.findUnique,
    ).toHaveBeenCalledWith({
      where: { id: event.id },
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
  });

  it("activates a subscription and marks its event processed atomically", async () => {
    const result = await processRazorpaySubscriptionWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      processed: true,
      duplicate: false,
      subscriptionUpdated: true,
      subscriptionStatus: "ACTIVE",
    });

    expect(
      mocks.tx.billingSubscription.update,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "local_subscription_123" },
        data: expect.objectContaining({
          status: "ACTIVE",
          razorpayCustomerId: "cus_provider_123",
        }),
      }),
    );

    expect(
      mocks.tx.billingWebhookEvent.update,
    ).toHaveBeenCalledWith({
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

    expect(
      mocks.prisma.billingWebhookEvent.update,
    ).not.toHaveBeenCalled();
  });

  it("does not process an event that is already processed", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      processedAt: new Date("2026-11-22T10:00:00.000Z"),
    });

    const result = await processRazorpaySubscriptionWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toEqual({
      processed: false,
      duplicate: true,
    });

    expect(
      mocks.tx.billingSubscription.update,
    ).not.toHaveBeenCalled();

    expect(
      mocks.tx.billingWebhookEvent.update,
    ).not.toHaveBeenCalled();
  });

  it("does not reactivate a terminal cancelled subscription", async () => {
    mocks.tx.billingSubscription.findUnique.mockResolvedValue({
      id: "local_subscription_123",
      status: "CANCELLED",
    });

    const result = await processRazorpaySubscriptionWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      processed: true,
      subscriptionUpdated: false,
      subscriptionStatus: "CANCELLED",
    });

    expect(
      mocks.tx.billingSubscription.update,
    ).toHaveBeenCalledWith({
      where: { id: "local_subscription_123" },
      data: {
        lastProviderEventAt: new Date(1795305600 * 1000),
      },
    });

    expect(
      mocks.tx.billingWebhookEvent.update,
    ).toHaveBeenCalledOnce();
  });


  it("acknowledges stale provider events without changing subscription state", async () => {
    mocks.tx.billingSubscription.findUnique.mockResolvedValue({
      id: "local_subscription_123",
      status: "ACTIVE",
      lastProviderEventAt: new Date("2026-11-23T00:00:00.000Z"),
    });

    const result = await processRazorpaySubscriptionWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      processed: true,
      duplicate: false,
      stale: true,
      subscriptionUpdated: false,
      subscriptionStatus: "ACTIVE",
    });

    expect(
      mocks.tx.billingSubscription.update,
    ).not.toHaveBeenCalled();

    expect(
      mocks.tx.billingWebhookEvent.update,
    ).toHaveBeenCalledOnce();
  });

  it("allows a halted subscription to become active again", async () => {
    mocks.tx.billingSubscription.findUnique.mockResolvedValue({
      id: "local_subscription_123",
      status: "HALTED",
      lastProviderEventAt: null,
    });

    const result = await processRazorpaySubscriptionWebhook(
      { eventRecordId: event.id },
      dependencies,
    );

    expect(result).toMatchObject({
      processed: true,
      subscriptionUpdated: true,
      subscriptionStatus: "ACTIVE",
    });

    expect(
      mocks.tx.billingSubscription.update,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "local_subscription_123" },
        data: expect.objectContaining({
          status: "ACTIVE",
          lastProviderEventAt: new Date(1795305600 * 1000),
        }),
      }),
    );
  });
  it("rejects events not supported by the subscription processor", async () => {
    mocks.tx.billingWebhookEvent.findUnique.mockResolvedValue({
      ...event,
      eventType: "payment.captured",
    });

    await expect(
      processRazorpaySubscriptionWebhook(
        { eventRecordId: event.id },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_EVENT",
    });

    expect(
      mocks.tx.billingSubscription.update,
    ).not.toHaveBeenCalled();
  });

  it("records a sanitized failure when the local subscription is missing", async () => {
    mocks.tx.billingSubscription.findUnique.mockResolvedValue(null);

    await expect(
      processRazorpaySubscriptionWebhook(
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
});