import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  readSecurityBody: vi.fn(),
  updateWorkspaceBillingProfile: vi.fn(),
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
  updateWorkspaceBillingProfile: mocks.updateWorkspaceBillingProfile,
  BillingError: class BillingError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

import { BillingError } from "@knock/auth-server";
import { PATCH } from "./route";

const auth = {
  environmentId: "env_123",
  session: { id: "session_123", userId: "user_123" },
  cookieName: "knock_session",
  isProduction: false,
};

const profile = {
  id: "profile_123",
  workspaceId: "workspace_123",
  billingEmail: "billing@example.com",
  legalName: "Example Private Limited",
  gstin: null,
  billingCountry: "IN",
  billingAddress: null,
};

function makeRequest() {
  return new NextRequest(
    "http://localhost:3000/api/v1/billing/profile",
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: "workspace_123",
        billingEmail: "billing@example.com",
      }),
    },
  );
}

describe("billing profile API route", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(auth);
    mocks.readSecurityBody.mockResolvedValue({
      data: {
        workspaceId: "workspace_123",
        billingEmail: "billing@example.com",
      },
    });
    mocks.updateWorkspaceBillingProfile.mockResolvedValue(profile);
  });

  it("updates the profile using the authenticated user", async () => {
    const response = await PATCH(makeRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ profile });
    expect(response.headers.get("cache-control")).toBe("no-store");

    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );

    expect(mocks.readSecurityBody).toHaveBeenCalledOnce();

    expect(mocks.updateWorkspaceBillingProfile).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: "workspace_123",
      billingEmail: "billing@example.com",
    });
  });

  it("returns the authentication response without reading the body", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json(
        { error: "Authentication is required." },
        { status: 401 },
      ),
    });

    const response = await PATCH(makeRequest());

    expect(response.status).toBe(401);
    expect(mocks.readSecurityBody).not.toHaveBeenCalled();
    expect(mocks.updateWorkspaceBillingProfile).not.toHaveBeenCalled();
  });

  it("returns body-validation responses without calling the service", async () => {
    mocks.readSecurityBody.mockResolvedValue({
      response: NextResponse.json(
        { error: "Content-Type must be application/json." },
        { status: 415 },
      ),
    });

    const response = await PATCH(makeRequest());

    expect(response.status).toBe(415);
    expect(mocks.updateWorkspaceBillingProfile).not.toHaveBeenCalled();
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
      mocks.updateWorkspaceBillingProfile.mockRejectedValue(
        new BillingError("Billing profile update failed.", code),
      );

      const response = await PATCH(makeRequest());

      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toMatchObject({
        error: "Billing profile update failed.",
        code,
      });
    },
  );

  it("returns a safe generic error for unexpected failures", async () => {
    mocks.updateWorkspaceBillingProfile.mockRejectedValue(
      new Error("private database details"),
    );

    const response = await PATCH(makeRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Unable to update the billing profile.",
    });
  });
});