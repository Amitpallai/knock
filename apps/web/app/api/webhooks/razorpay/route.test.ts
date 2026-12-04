import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  receive: vi.fn(),
  dispatch: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  receiveRazorpayBillingWebhook: mocks.receive,
  dispatchRazorpayBillingWebhook: mocks.dispatch,
  RazorpayWebhookError: class RazorpayWebhookError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

import { POST } from "./route";

function makeRequest(options?: {
  body?: string;
  signature?: string;
  eventId?: string;
  contentType?: string;
}) {
  return new NextRequest(
    "http://localhost/api/webhooks/razorpay",
    {
      method: "POST",
      headers: {
        "content-type": options?.contentType ?? "application/json",
        "x-razorpay-signature": options?.signature ?? "valid-signature",
        "x-razorpay-event-id": options?.eventId ?? "evt_123",
      },
      body: options?.body ?? '{"entity":"event"}',
    },
  );
}

describe("POST /api/webhooks/razorpay", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.receive.mockResolvedValue({
      accepted: true,
      duplicate: false,
      processable: true,
      eventType: "subscription.activated",
      eventRecordId: "record_123",
    });

    mocks.dispatch.mockResolvedValue({
      routed: true,
      processed: true,
      duplicate: false,
      subscriptionUpdated: true,
      subscriptionStatus: "ACTIVE",
    });
  });

  it("verifies and stores the raw body before dispatching", async () => {
    const rawBody = '{"entity":"event","event":"subscription.activated"}';

    const response = await POST(makeRequest({ body: rawBody }));

    expect(mocks.receive).toHaveBeenCalledWith({
      rawBody,
      signature: "valid-signature",
      eventId: "evt_123",
    });

    expect(mocks.dispatch).toHaveBeenCalledWith({
      eventRecordId: "record_123",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");

    await expect(response.json()).resolves.toMatchObject({
      accepted: true,
      processed: true,
      eventType: "subscription.activated",
    });
  });

  it("rejects missing Razorpay headers", async () => {
    const response = await POST(
      makeRequest({ signature: "" }),
    );

    expect(response.status).toBe(400);
    expect(mocks.receive).not.toHaveBeenCalled();
  });

  it("rejects unsupported content types", async () => {
    const response = await POST(
      makeRequest({ contentType: "text/plain" }),
    );

    expect(response.status).toBe(415);
    expect(mocks.receive).not.toHaveBeenCalled();
  });

  it("returns 200 for durably stored deferred events", async () => {
    mocks.dispatch.mockResolvedValue({
      routed: false,
      processed: false,
      duplicate: false,
      deferred: true,
      reason: "NO_PROCESSOR_REGISTERED",
      eventType: "payment.captured",
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      accepted: true,
      deferred: true,
      eventType: "payment.captured",
    });
  });

  it("returns 200 for already-processed duplicates", async () => {
    mocks.receive.mockResolvedValue({
      accepted: true,
      duplicate: true,
      processable: false,
      eventType: "subscription.activated",
      eventRecordId: "record_123",
    });

    mocks.dispatch.mockResolvedValue({
      routed: false,
      processed: false,
      duplicate: true,
      deferred: false,
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      accepted: true,
      duplicate: true,
    });
  });

  it("returns 401 for an invalid signature", async () => {
    const { RazorpayWebhookError } = await import("@knock/auth-server");

    mocks.receive.mockRejectedValue(
      new RazorpayWebhookError(
        "Razorpay webhook signature verification failed.",
        "INVALID_SIGNATURE",
      ),
    );

    const response = await POST(makeRequest());

    expect(response.status).toBe(401);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("returns 503 when processing fails", async () => {
    mocks.dispatch.mockRejectedValue(new Error("PROCESSING_FAILED"));

    const response = await POST(makeRequest());

    expect(response.status).toBe(503);
  });
});
