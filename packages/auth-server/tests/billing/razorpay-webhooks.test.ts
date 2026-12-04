
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    billingWebhookEvent: {
      create: vi.fn(),
      findUnique: vi.fn(),
    },
  },
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

import { receiveRazorpayBillingWebhook } from "../../src/billing/providers/razorpay-webhooks";

const SECRET = "test-webhook-secret";

function makeRequest(
  body = JSON.stringify({
    entity: "event",
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: "pay_test_123",
          amount: 50000,
          currency: "INR",
        },
      },
    },
  }),
) {
  return {
    rawBody: body,
    signature: createHmac("sha256", SECRET)
      .update(body)
      .digest("hex"),
    eventId: "evt_test_123",
  };
}

const dependencies = {
  db: mocks.prisma,
  getSecret: () => SECRET,
};

describe("receiveRazorpayBillingWebhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.billingWebhookEvent.create.mockResolvedValue({
      id: "event_local_123",
      processedAt: null,
    });

    mocks.prisma.billingWebhookEvent.findUnique.mockResolvedValue({
      id: "event_local_123",
      eventType: "payment.captured",
      processedAt: null,
    });
  });

  it("verifies and stores a valid webhook", async () => {
    const result = await receiveRazorpayBillingWebhook(
      makeRequest(),
      dependencies,
    );

    expect(result).toMatchObject({
      accepted: true,
      duplicate: false,
      eventType: "payment.captured",
      eventRecordId: "event_local_123",
    });

    expect(
      mocks.prisma.billingWebhookEvent.create,
    ).toHaveBeenCalledOnce();

    expect(
      mocks.prisma.billingWebhookEvent.create,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          razorpayEventId: "evt_test_123",
          eventType: "payment.captured",
        }),
      }),
    );
  });

  it("rejects an invalid signature without storing the event", async () => {
    await expect(
      receiveRazorpayBillingWebhook(
        {
          ...makeRequest(),
          signature: "0".repeat(64),
        },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_SIGNATURE",
    });

    expect(
      mocks.prisma.billingWebhookEvent.create,
    ).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON after signature verification", async () => {
    await expect(
      receiveRazorpayBillingWebhook(
        makeRequest("{invalid-json"),
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_PAYLOAD",
    });

    expect(
      mocks.prisma.billingWebhookEvent.create,
    ).not.toHaveBeenCalled();
  });

  it("rejects an invalid event envelope", async () => {
    const body = JSON.stringify({
      entity: "not-an-event",
      event: "payment.captured",
      payload: {},
    });

    await expect(
      receiveRazorpayBillingWebhook(
        makeRequest(body),
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_PAYLOAD",
    });
  });

  it("rejects missing event IDs", async () => {
    await expect(
      receiveRazorpayBillingWebhook(
        {
          ...makeRequest(),
          eventId: "",
        },
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(
      mocks.prisma.billingWebhookEvent.create,
    ).not.toHaveBeenCalled();
  });

  it("rejects oversized request bodies", async () => {
    await expect(
      receiveRazorpayBillingWebhook(
        makeRequest("x".repeat(1024 * 1024 + 1)),
        dependencies,
      ),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(
      mocks.prisma.billingWebhookEvent.create,
    ).not.toHaveBeenCalled();
  });

  it("allows retrying an existing event that has not been processed", async () => {
    mocks.prisma.billingWebhookEvent.create.mockRejectedValue({
      code: "P2002",
    });

    mocks.prisma.billingWebhookEvent.findUnique.mockResolvedValue({
      id: "event_local_123",
      eventType: "payment.captured",
      processedAt: null,
    });

    const result = await receiveRazorpayBillingWebhook(
      makeRequest(),
      dependencies,
    );

    expect(result).toMatchObject({
      accepted: true,
      duplicate: true,
      processable: true,
      eventType: "payment.captured",
      eventRecordId: "event_local_123",
    });
  });

  it("does not reprocess an event that has already been processed", async () => {
    mocks.prisma.billingWebhookEvent.create.mockRejectedValue({
      code: "P2002",
    });

    mocks.prisma.billingWebhookEvent.findUnique.mockResolvedValue({
      id: "event_local_123",
      eventType: "payment.captured",
      processedAt: new Date("2026-11-22T10:00:00.000Z"),
    });

    const result = await receiveRazorpayBillingWebhook(
      makeRequest(),
      dependencies,
    );

    expect(result).toMatchObject({
      accepted: true,
      duplicate: true,
      processable: false,
      eventType: "payment.captured",
      eventRecordId: "event_local_123",
    });
  });

  it("propagates unexpected database errors", async () => {
    mocks.prisma.billingWebhookEvent.create.mockRejectedValue(
      new Error("Database unavailable"),
    );

    await expect(
      receiveRazorpayBillingWebhook(
        makeRequest(),
        dependencies,
      ),
    ).rejects.toThrow("Database unavailable");
  });
});
