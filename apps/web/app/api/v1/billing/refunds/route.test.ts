import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { BillingError } from "@knock/auth-server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  createWorkspaceRefund: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@knock/auth-server", () => ({
  createWorkspaceRefund: mocks.createWorkspaceRefund,
  BillingError: class BillingError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

import { POST } from "./route";

const ORIGIN = "http://localhost:3000";

const auth = {
  environmentId: "env_123",
  session: { id: "session_123", userId: "user_123" },
  cookieName: "knock_session",
  isProduction: false,
};

const refundInput = {
  workspaceId: "workspace_123",
  paymentId: "payment_123",
  amountPaise: 50000,
};

function makeRequest(
  body: unknown = refundInput,
  idempotencyKey = "refund_request_123",
) {
  return new NextRequest(`${ORIGIN}/api/v1/billing/refunds`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
}

describe("billing refund API route", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(auth);

    mocks.createWorkspaceRefund.mockResolvedValue({
      refund: {
        id: "refund_local_123",
        amountPaise: 50000,
        currency: "INR",
        status: "PENDING",
        requestState: "ACCEPTED",
        providerRefundId: "rfp_private_provider_id",
      },
    });
  });

  it("creates a refund request and returns only safe refund fields", async () => {
    const response = await POST(makeRequest());

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      success: true,
      refund: {
        id: "refund_local_123",
        amountPaise: 50000,
        currency: "INR",
        status: "PENDING",
        requestState: "ACCEPTED",
      },
    });

    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );

    expect(mocks.createWorkspaceRefund).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: refundInput.workspaceId,
      paymentId: refundInput.paymentId,
      amountPaise: refundInput.amountPaise,
      idempotencyKey: "refund_request_123",
    });
  });

  it("returns the authentication response without calling the refund service", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json(
        { error: "Authentication is required." },
        { status: 401 },
      ),
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(401);
    expect(mocks.createWorkspaceRefund).not.toHaveBeenCalled();
  });

  it("rejects unexpected request fields", async () => {
    const response = await POST(
      makeRequest({
        ...refundInput,
        userId: "another-user",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.createWorkspaceRefund).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...refundInput, amountPaise: 0 }],
    [{ ...refundInput, amountPaise: -100 }],
    [{ ...refundInput, amountPaise: 1.5 }],
    [{ ...refundInput, amountPaise: Number.MAX_SAFE_INTEGER + 1 }],
    [{ ...refundInput, paymentId: "" }],
    [{ ...refundInput, workspaceId: "" }],
  ])("rejects invalid refund input", async (body) => {
    const response = await POST(makeRequest(body));

    expect(response.status).toBe(400);
    expect(mocks.createWorkspaceRefund).not.toHaveBeenCalled();
  });

  it("forwards a missing idempotency key to the service for validation", async () => {
    mocks.createWorkspaceRefund.mockRejectedValue(
      new BillingError("A valid Idempotency-Key is required.", "INVALID_INPUT"),
    );

    const response = await POST(makeRequest(refundInput, ""));

    expect(response.status).toBe(400);
    expect(mocks.createWorkspaceRefund).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: "" }),
    );
  });

  it.each([
    ["INVALID_INPUT", 400],
    ["FORBIDDEN", 403],
    ["NOT_FOUND", 404],
    ["CONFLICT", 409],
    ["PROVIDER_ERROR", 502],
  ] as const)(
    "maps billing error %s to HTTP %i",
    async (code, expectedStatus) => {
      mocks.createWorkspaceRefund.mockRejectedValue(
        new BillingError("Refund request failed.", code),
      );

      const response = await POST(makeRequest());

      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toMatchObject({
        error: "Refund request failed.",
        code,
      });
    },
  );

  it("returns a safe generic error for unexpected failures", async () => {
    mocks.createWorkspaceRefund.mockRejectedValue(
      new Error("Internal provider details"),
    );

    const response = await POST(makeRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Unable to process the refund request.",
    });
  });
});