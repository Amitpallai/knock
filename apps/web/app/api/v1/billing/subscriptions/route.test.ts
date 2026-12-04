import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  readSecurityBody: vi.fn(),
  createWorkspaceSubscription: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@/lib/account-security-api", () => ({
  readSecurityBody: mocks.readSecurityBody,
  securityJson: (body: unknown, status = 200) =>
    NextResponse.json(body, {
      status,
      headers: {
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    }),
}));

vi.mock("@knock/auth-server", () => ({
  createWorkspaceSubscription: mocks.createWorkspaceSubscription,
  BillingError: class BillingError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

import { BillingError } from "@knock/auth-server";
import { POST } from "./route";

const auth = {
  environmentId: "env_123",
  session: { id: "session_123", userId: "user_123" },
  cookieName: "knock_session",
  isProduction: false,
};

const bodyData = {
  workspaceId: "workspace_123",
  planId: "plan_123",
};

function makeRequest() {
  return new NextRequest(
    "http://localhost:3000/api/v1/billing/subscriptions",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bodyData),
    },
  );
}

describe("billing subscription creation API route", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(auth);
    mocks.readSecurityBody.mockResolvedValue({ data: bodyData });
    mocks.createWorkspaceSubscription.mockResolvedValue({
      subscription: {
        id: "local_subscription_123",
        status: "CREATED",
        razorpaySubscriptionId: "provider_secret_id",
      },
      authorizationUrl: "https://razorpay.com/checkout/example",
    });
  });

  it("creates a subscription and returns only safe fields", async () => {
    const response = await POST(makeRequest());

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      subscription: {
        id: "local_subscription_123",
        status: "CREATED",
      },
      authorizationUrl: "https://razorpay.com/checkout/example",
    });

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );
    expect(mocks.readSecurityBody).toHaveBeenCalledOnce();
    expect(mocks.createWorkspaceSubscription).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: "workspace_123",
      planId: "plan_123",
    });
  });

  it("returns authentication failures without reading the body", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json(
        { error: "Authentication is required." },
        { status: 401 },
      ),
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(401);
    expect(mocks.readSecurityBody).not.toHaveBeenCalled();
    expect(mocks.createWorkspaceSubscription).not.toHaveBeenCalled();
  });

  it("returns body-validation failures without calling the service", async () => {
    mocks.readSecurityBody.mockResolvedValue({
      response: NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 },
      ),
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(400);
    expect(mocks.createWorkspaceSubscription).not.toHaveBeenCalled();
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
      mocks.createWorkspaceSubscription.mockRejectedValue(
        new BillingError("Subscription creation failed.", code),
      );

      const response = await POST(makeRequest());

      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toMatchObject({
        error: "Subscription creation failed.",
        code,
      });
    },
  );

  it("returns a safe generic error for unexpected failures", async () => {
    mocks.createWorkspaceSubscription.mockRejectedValue(
      new Error("private provider credentials"),
    );

    const response = await POST(makeRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Unable to create the subscription.",
    });
  });
});