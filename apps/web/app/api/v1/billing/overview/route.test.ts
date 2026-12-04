import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  getWorkspaceBillingOverview: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@knock/auth-server", () => ({
  getWorkspaceBillingOverview: mocks.getWorkspaceBillingOverview,
  BillingError: class BillingError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

import { BillingError } from "@knock/auth-server";
import { GET } from "./route";

const ORIGIN = "http://localhost:3000";
const auth = {
  environmentId: "env_123",
  session: { id: "session_123", userId: "user_123" },
  cookieName: "knock_session",
  isProduction: false,
};

const overview = {
  id: "workspace_123",
  name: "Example Workspace",
  billingProfile: null,
  subscriptions: [],
  payments: [],
  invoices: [],
  usageRecords: [],
};

function makeRequest(workspaceId: string | null = "workspace_123") {
  const url = new URL(`${ORIGIN}/api/v1/billing/overview`);

  if (workspaceId !== null) {
    url.searchParams.set("workspaceId", workspaceId);
  }

  return new NextRequest(url);
}

describe("billing overview API route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateCustomerSession.mockResolvedValue(auth);
    mocks.getWorkspaceBillingOverview.mockResolvedValue(overview);
  });

  it("returns the workspace billing overview", async () => {
    const response = await GET(makeRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ overview });
    expect(response.headers.get("cache-control")).toBe("no-store");

    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      false,
    );

    expect(mocks.getWorkspaceBillingOverview).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: "workspace_123",
    });
  });

  it("returns the authentication response without calling the service", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json(
        { error: "Authentication is required." },
        { status: 401 },
      ),
    });

    const response = await GET(makeRequest());

    expect(response.status).toBe(401);
    expect(mocks.getWorkspaceBillingOverview).not.toHaveBeenCalled();
  });

  it.each([null, "", "   ", "x".repeat(129)])(
    "rejects invalid workspace IDs",
    async (workspaceId) => {
      const response = await GET(makeRequest(workspaceId));

      expect(response.status).toBe(400);
      expect(mocks.getWorkspaceBillingOverview).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["INVALID_INPUT", 400],
    ["FORBIDDEN", 403],
    ["NOT_FOUND", 404],
    ["CONFLICT", 409],
    ["PROVIDER_ERROR", 502],
  ] as const)(
    "maps billing error %s to HTTP %i",
    async (code, expectedStatus) => {
      mocks.getWorkspaceBillingOverview.mockRejectedValue(
        new BillingError("Billing request failed.", code),
      );

      const response = await GET(makeRequest());

      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toMatchObject({
        error: "Billing request failed.",
        code,
      });
    },
  );

  it("returns a safe generic error for unexpected failures", async () => {
    mocks.getWorkspaceBillingOverview.mockRejectedValue(
      new Error("private database details"),
    );

    const response = await GET(makeRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Unable to load the billing overview.",
    });
  });
});