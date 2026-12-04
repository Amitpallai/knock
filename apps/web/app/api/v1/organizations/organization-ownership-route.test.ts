import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  transferOrganizationOwnership: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@knock/auth-server", () => ({
  transferOrganizationOwnership: mocks.transferOrganizationOwnership,
  OrganizationAdminError: class OrganizationAdminError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
  OrganizationError: class OrganizationError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.name = "OrganizationError";
      this.code = code;
    }
  },
}));

import { OrganizationError } from "@knock/auth-server";
import { POST } from "./[organizationId]/ownership/transfer/route";

const ORIGIN = "http://localhost";
const BASE = "/api/v1/organizations/org_test/ownership/transfer";

const authSuccess = {
  environmentId: "env_test",
  session: {
    id: "session_test",
    userId: "user_test",
  },
};

const context = {
  params: Promise.resolve({ organizationId: "org_test" }),
};

function request(body?: unknown) {
  const headers = new Headers({ origin: ORIGIN });

  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }

  return new NextRequest(`${ORIGIN}${BASE}`, {
    method: "POST",
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("POST organization ownership transfer", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(authSuccess);
    mocks.transferOrganizationOwnership.mockResolvedValue({
      organizationId: "org_test",
      previousOwnerUserId: "user_test",
      newOwnerUserId: "user_member",
    });
  });

  it("transfers ownership using the authenticated user and organization", async () => {
    const response = await POST(
      request({ newOwnerUserId: "user_member" }),
      context,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      ownership: {
        organizationId: "org_test",
        previousOwnerUserId: "user_test",
        newOwnerUserId: "user_member",
      },
    });

    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );

    expect(mocks.transferOrganizationOwnership).toHaveBeenCalledWith({
      environmentId: "env_test",
      organizationId: "org_test",
      userId: "user_test",
      newOwnerUserId: "user_member",
    });
  });

  it("returns the authentication response without calling the service", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });

    const response = await POST(
      request({ newOwnerUserId: "user_member" }),
      context,
    );

    expect(response.status).toBe(401);
    expect(mocks.transferOrganizationOwnership).not.toHaveBeenCalled();
  });

  it("rejects an empty target user ID", async () => {
    const response = await POST(request({ newOwnerUserId: " " }), context);

    expect(response.status).toBe(400);
    expect(mocks.transferOrganizationOwnership).not.toHaveBeenCalled();
  });

  it("rejects unexpected request properties", async () => {
    const response = await POST(
      request({
        newOwnerUserId: "user_member",
        role: "OWNER",
      }),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.transferOrganizationOwnership).not.toHaveBeenCalled();
  });

  it("maps protected-owner errors to 403", async () => {
    mocks.transferOrganizationOwnership.mockRejectedValue(
      new OrganizationError(
        "Ownership transfer is not allowed",
        "OWNER_PROTECTED",
      ),
    );

    const response = await POST(
      request({ newOwnerUserId: "user_member" }),
      context,
    );

    expect(response.status).toBe(403);
  });
});
