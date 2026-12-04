import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { BillingError } from "@knock/auth-server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  cancelWorkspaceSubscription: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@knock/auth-server", () => ({
  cancelWorkspaceSubscription: mocks.cancelWorkspaceSubscription,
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

const cancellationInput = {
  workspaceId: "workspace_123",
  atCycleEnd: true,
};

function makeRequest(body: unknown = cancellationInput) {
  return new NextRequest(
    `${ORIGIN}/api/v1/billing/subscriptions/sub_local_123/cancel`,
    {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
}

function makeContext(subscriptionId = "sub_local_123") {
  return {
    params: Promise.resolve({ subscriptionId }),
  };
}

describe("billing subscription cancellation API route", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(auth);

    mocks.cancelWorkspaceSubscription.mockResolvedValue({
      subscription: {
        id: "sub_local_123",
        status: "ACTIVE",
        cancelAtPeriodEnd: true,
        razorpaySubscriptionId: "private_provider_id",
      },
    });
  });

  it("cancels a subscription and returns only safe fields", async () => {
    const response = await POST(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      subscription: {
        id: "sub_local_123",
        status: "ACTIVE",
        cancelAtPeriodEnd: true,
      },
    });

    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );

    expect(mocks.cancelWorkspaceSubscription).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: cancellationInput.workspaceId,
      subscriptionId: "sub_local_123",
      atCycleEnd: true,
    });
  });

  it("returns the authentication response without calling the service", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json(
        { error: "Authentication is required." },
        { status: 401 },
      ),
    });

    const response = await POST(makeRequest(), makeContext());

    expect(response.status).toBe(401);
    expect(mocks.cancelWorkspaceSubscription).not.toHaveBeenCalled();
  });

  it("rejects unexpected request fields", async () => {
    const response = await POST(
      makeRequest({ ...cancellationInput, userId: "other_user" }),
      makeContext(),
    );

    expect(response.status).toBe(400);
    expect(mocks.cancelWorkspaceSubscription).not.toHaveBeenCalled();
  });

  it.each([
    [{ workspaceId: "", atCycleEnd: true }],
    [{ workspaceId: "workspace_123", atCycleEnd: "true" }],
    [{ workspaceId: "workspace_123", atCycleEnd: 1 }],
    [{ workspaceId: "workspace_123" }],
    [{ atCycleEnd: true }],
  ])("rejects invalid cancellation input", async (body) => {
    const response = await POST(makeRequest(body), makeContext());

    expect(response.status).toBe(400);
    expect(mocks.cancelWorkspaceSubscription).not.toHaveBeenCalled();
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
      mocks.cancelWorkspaceSubscription.mockRejectedValue(
        new BillingError("Cancellation failed.", code),
      );

      const response = await POST(makeRequest(), makeContext());

      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toMatchObject({
        error: "Cancellation failed.",
        code,
      });
    },
  );

  it("returns a safe generic error for unexpected failures", async () => {
    mocks.cancelWorkspaceSubscription.mockRejectedValue(
      new Error("private provider details"),
    );

    const response = await POST(makeRequest(), makeContext());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Unable to cancel the subscription.",
    });
  });
});