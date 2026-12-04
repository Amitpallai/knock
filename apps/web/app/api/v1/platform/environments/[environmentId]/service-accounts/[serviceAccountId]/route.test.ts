import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  revokeServiceAccount: vi.fn(),
  getPlatformUser: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class ServiceAccountError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_INPUT"
        | "NOT_FOUND"
        | "FORBIDDEN"
        | "INVALID_CREDENTIALS",
    ) {
      super(message);
      this.name = "ServiceAccountError";
    }
  }

  return {
    revokeServiceAccount: mocks.revokeServiceAccount,
    ServiceAccountError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { DELETE } from "./route";
import { ServiceAccountError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/environments/env_123/service-accounts/svc_123";

const context = {
  params: Promise.resolve({
    environmentId: "env_123",
    serviceAccountId: "svc_123",
  }),
};

function makeRequest(extraHeaders: Record<string, string> = {}) {
  return new NextRequest(URL, {
    method: "DELETE",
    headers: {
      origin: "http://localhost:3000",
      ...extraHeaders,
    },
  });
}

describe("Service account revocation route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.Knock_DASHBOARD_ORIGIN = "http://localhost:3000";
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.revokeServiceAccount.mockResolvedValue({ success: true });
  });

  it("revokes the account using the authenticated user and both route IDs", async () => {
    const response = await DELETE(makeRequest(), context);

    expect(response.status).toBe(200);
    expect(mocks.revokeServiceAccount).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      serviceAccountId: "svc_123",
    });
    expect(await response.json()).toEqual({ success: true });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("rejects invalid origins before authentication or revocation", async () => {
    const response = await DELETE(
      makeRequest({ origin: "https://attacker.example" }),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.revokeServiceAccount).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await DELETE(makeRequest(), context);

    expect(response.status).toBe(401);
    expect(mocks.revokeServiceAccount).not.toHaveBeenCalled();
  });

  it("maps permission errors to 403", async () => {
    mocks.revokeServiceAccount.mockRejectedValue(
      new ServiceAccountError("Management forbidden.", "FORBIDDEN"),
    );

    const response = await DELETE(makeRequest(), context);

    expect(response.status).toBe(403);
  });

  it("maps missing accounts to 404", async () => {
    mocks.revokeServiceAccount.mockRejectedValue(
      new ServiceAccountError("Service account not found.", "NOT_FOUND"),
    );

    const response = await DELETE(makeRequest(), context);

    expect(response.status).toBe(404);
  });
});