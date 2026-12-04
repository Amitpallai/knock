import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  rotateServiceAccountSecret: vi.fn(),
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
    rotateServiceAccountSecret: mocks.rotateServiceAccountSecret,
    ServiceAccountError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { POST } from "./route";
import { ServiceAccountError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/environments/env_123/service-accounts/svc_123/rotate-secret";

const context = {
  params: Promise.resolve({
    environmentId: "env_123",
    serviceAccountId: "svc_123",
  }),
};

function makeRequest(extraHeaders: Record<string, string> = {}) {
  return new NextRequest(URL, {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      ...extraHeaders,
    },
  });
}

describe("Service account secret rotation route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.Knock_DASHBOARD_ORIGIN = "http://localhost:3000";
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.rotateServiceAccountSecret.mockResolvedValue({
      serviceAccount: {
        id: "svc_123",
        name: "Backend worker",
        clientId: "af_svc_example",
        secretPrefix: "af_svc_secret_new_prefix",
        scopes: ["profile:read"],
        createdAt: "2026-01-01T00:00:00.000Z",
        expiresAt: null,
        lastUsedAt: null,
        revokedAt: null,
      },
      clientSecret: "af_svc_secret_new_one_time_value",
    });
  });

  it("rotates the secret using the authenticated user and route IDs", async () => {
    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(200);
    expect(mocks.rotateServiceAccountSecret).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      serviceAccountId: "svc_123",
    });

    const body = await response.json();
    expect(body.clientSecret).toBe("af_svc_secret_new_one_time_value");
    expect(body.serviceAccount.id).toBe("svc_123");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("rejects invalid origins before authentication or rotation", async () => {
    const response = await POST(
      makeRequest({ origin: "https://attacker.example" }),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.rotateServiceAccountSecret).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(401);
    expect(mocks.rotateServiceAccountSecret).not.toHaveBeenCalled();
  });

  it("maps permission errors to 403", async () => {
    mocks.rotateServiceAccountSecret.mockRejectedValue(
      new ServiceAccountError("Management forbidden.", "FORBIDDEN"),
    );

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(403);
  });

  it("maps missing accounts to 404", async () => {
    mocks.rotateServiceAccountSecret.mockRejectedValue(
      new ServiceAccountError("Service account not found.", "NOT_FOUND"),
    );

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(404);
  });
});