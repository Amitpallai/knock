import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  processPendingRazorpayBillingWebhooks,
  runRazorpayBillingWebhookWorker,
} from "../../src/billing/providers/razorpay-billing-webhook-worker";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  dispatch: vi.fn(),
  processBatch: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    billingWebhookEvent: {
      findMany: mocks.findMany,
    },
  },
}));
vi.mock("../../src/billing/providers/razorpay-webhook-dispatcher", () => ({
  dispatchRazorpayBillingWebhook: mocks.dispatch,
}));

import { dispatchRazorpayBillingWebhook } from "../../src/billing/providers/razorpay-webhook-dispatcher";

const db = {
  billingWebhookEvent: {
    findMany: mocks.findMany,
  },
} as never;

describe("Razorpay billing webhook recovery worker", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();

    mocks.findMany.mockResolvedValue([]);
    mocks.dispatch.mockResolvedValue({
      routed: true,
      processed: true,
      duplicate: false,
    });
  });

  it("loads only supported, unprocessed events below the attempt limit", async () => {
    await processPendingRazorpayBillingWebhooks({ db });

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          processedAt: null,
          eventType: {
            in: expect.arrayContaining([
              "subscription.activated",
              "payment.captured",
              "refund.processed",
            ]),
          },
          processingAttempts: { lt: 10 },
          deadLetteredAt: null,
          OR: [
            { nextAttemptAt: null },
            { nextAttemptAt: { lte: expect.any(Date) } },
          ],
        },
        take: 25,
        orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
      }),
    );
  });

  it("dispatches each selected event through the existing dispatcher", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "event-1", eventType: "payment.captured", processingAttempts: 0 },
      { id: "event-2", eventType: "refund.processed", processingAttempts: 1 },
    ]);

    const result = await processPendingRazorpayBillingWebhooks({ db });

    expect(mocks.dispatch).toHaveBeenCalledTimes(2);
    expect(mocks.dispatch).toHaveBeenNthCalledWith(1, {
      eventRecordId: "event-1",
    });
    expect(mocks.dispatch).toHaveBeenNthCalledWith(2, {
      eventRecordId: "event-2",
    });
    expect(result).toEqual({
      selected: 2,
      processed: 2,
      deferred: 0,
      failed: 0,
      skipped: 0,
    });
  });

  it("counts deferred events without treating them as failures", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "event-1", eventType: "payment.captured", processingAttempts: 0 },
    ]);
    mocks.dispatch.mockResolvedValue({
      routed: false,
      processed: false,
      duplicate: false,
      deferred: true,
    });

    const result = await processPendingRazorpayBillingWebhooks({ db });

    expect(result.deferred).toBe(1);
    expect(result.failed).toBe(0);
  });

  it("continues processing after an individual event fails", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "event-1", eventType: "payment.captured", processingAttempts: 0 },
      { id: "event-2", eventType: "refund.processed", processingAttempts: 0 },
    ]);
    mocks.dispatch
      .mockRejectedValueOnce(new Error("sensitive provider details"))
      .mockResolvedValueOnce({
        routed: true,
        processed: true,
        duplicate: false,
      });

    const result = await processPendingRazorpayBillingWebhooks({ db });

    expect(result.failed).toBe(1);
    expect(result.processed).toBe(1);
  });

  it("counts already processed events as skipped", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "event-1", eventType: "payment.captured", processingAttempts: 1 },
    ]);
    mocks.dispatch.mockResolvedValue({
      routed: false,
      processed: false,
      duplicate: true,
      deferred: false,
    });

    const result = await processPendingRazorpayBillingWebhooks({ db });

    expect(result.skipped).toBe(1);
  });

  it("rejects invalid batch and retry configuration", async () => {
    await expect(
      processPendingRazorpayBillingWebhooks({ db, batchSize: 0 }),
    ).rejects.toThrow("Invalid Razorpay billing worker configuration.");

    await expect(
      processPendingRazorpayBillingWebhooks({ db, maxAttempts: 0 }),
    ).rejects.toThrow("Invalid Razorpay billing worker configuration.");
  });

  it("stops polling after shutdown is requested", async () => {
    const controller = new AbortController();

    mocks.processBatch.mockImplementation(async () => {
      controller.abort();
      return {
        selected: 0,
        processed: 0,
        deferred: 0,
        failed: 0,
        skipped: 0,
      };
    });

    await runRazorpayBillingWebhookWorker(controller.signal, {
      processBatch: mocks.processBatch,
      pollIntervalMs: 1_000,
    });

    expect(mocks.processBatch).toHaveBeenCalledOnce();
  });

  it("rejects an unsafe polling interval", async () => {
    const controller = new AbortController();

    await expect(
      runRazorpayBillingWebhookWorker(controller.signal, {
        pollIntervalMs: 10,
      }),
    ).rejects.toThrow("Invalid Razorpay billing worker poll interval.");
  });
});
