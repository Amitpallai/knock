import { describe, expect, it, vi } from "vitest";
import {
  getRazorpayWebhookRetryDelayMs,
  recordRazorpayWebhookFailure,
} from "../../src/billing/providers/razorpay-webhook-retry";

describe("Razorpay webhook retry policy", () => {
  it("uses exponential delays capped at one hour", () => {
    expect(getRazorpayWebhookRetryDelayMs(1)).toBe(60_000);
    expect(getRazorpayWebhookRetryDelayMs(2)).toBe(120_000);
    expect(getRazorpayWebhookRetryDelayMs(3)).toBe(240_000);
    expect(getRazorpayWebhookRetryDelayMs(6)).toBe(1_920_000);
    expect(getRazorpayWebhookRetryDelayMs(7)).toBe(3_600_000);
    expect(getRazorpayWebhookRetryDelayMs(10)).toBe(3_600_000);
  });

  it("rejects invalid retry attempts", () => {
    expect(() => getRazorpayWebhookRetryDelayMs(0)).toThrow();
    expect(() => getRazorpayWebhookRetryDelayMs(-1)).toThrow();
    expect(() => getRazorpayWebhookRetryDelayMs(1.5)).toThrow();
  });

  it("records a retry under an advisory lock", async () => {
    const now = new Date("2026-11-23T12:00:00.000Z");
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      billingWebhookEvent: {
        findUnique: vi.fn().mockResolvedValue({
          id: "event_123",
          processedAt: null,
          processingAttempts: 1,
          deadLetteredAt: null,
        }),
        update: vi.fn().mockResolvedValue({ id: "event_123" }),
      },
    };

    const db = {
      $transaction: vi.fn(async (callback) => callback(tx)),
    };

    const result = await recordRazorpayWebhookFailure(
      db as never,
      "event_123",
      "PROCESSING_FAILED",
      { now },
    );

    expect(result).toBe("recorded");
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.billingWebhookEvent.update).toHaveBeenCalledWith({
      where: { id: "event_123" },
      data: {
        processingAttempts: 2,
        lastAttemptAt: now,
        nextAttemptAt: new Date(now.getTime() + 120_000),
        deadLetteredAt: null,
        lastError: "PROCESSING_FAILED",
      },
    });
  });

  it("dead-letters the event on the tenth failed attempt", async () => {
    const now = new Date("2026-11-23T12:00:00.000Z");
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      billingWebhookEvent: {
        findUnique: vi.fn().mockResolvedValue({
          id: "event_123",
          processedAt: null,
          processingAttempts: 9,
          deadLetteredAt: null,
        }),
        update: vi.fn().mockResolvedValue({ id: "event_123" }),
      },
    };

    const db = {
      $transaction: vi.fn(async (callback) => callback(tx)),
    };

    await recordRazorpayWebhookFailure(
      db as never,
      "event_123",
      "PROCESSING_FAILED",
      { now },
    );

    expect(tx.billingWebhookEvent.update).toHaveBeenCalledWith({
      where: { id: "event_123" },
      data: {
        processingAttempts: 10,
        lastAttemptAt: now,
        nextAttemptAt: null,
        deadLetteredAt: now,
        lastError: "PROCESSING_FAILED",
      },
    });
  });

  it("does not update an already processed event", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      billingWebhookEvent: {
        findUnique: vi.fn().mockResolvedValue({
          id: "event_123",
          processedAt: new Date(),
          processingAttempts: 1,
          deadLetteredAt: null,
        }),
        update: vi.fn(),
      },
    };

    const db = {
      $transaction: vi.fn(async (callback) => callback(tx)),
    };

    const result = await recordRazorpayWebhookFailure(
      db as never,
      "event_123",
      "PROCESSING_FAILED",
    );

    expect(result).toBe("skipped");
    expect(tx.billingWebhookEvent.update).not.toHaveBeenCalled();
  });
});