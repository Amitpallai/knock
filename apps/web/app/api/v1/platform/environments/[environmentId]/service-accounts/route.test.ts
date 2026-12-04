import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createServiceAccount: vi.fn(),
  listServiceAccounts: vi.fn(),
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
    createServiceAccount: mocks.createServiceAccount,
    listServiceAccounts: mocks.listServiceAccounts,
    ServiceAccountError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { GET, POST } from "./route";
import { ServiceAccountError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/environments/env_123/service-accounts";

const context = {
  params: Promise.resolve({ environmentId: "env_123" }),
};

const account = {
  id: "svc_123",
  name: "Backend worker",
  clientId: "af_svc_example",
  secretPrefix: "af_svc_secret_prefix",
  scopes: ["profile:read"],
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  lastUsedAt: null,
  revokedAt: null,
};

function makeRequest(
  method: string,
  body?: string,
  extraHeaders: Record<string, string> = {},
) {
  return new NextRequest(URL, {
    method,
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
      ...extraHeaders,
    },
    ...(body === undefined ? {} : { body }),
  });
}

describe("Service account collection routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.Knock_DASHBOARD_ORIGIN = "http://localhost:3000";
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.listServiceAccounts.mockResolvedValue({
      environment: {
        id: "env_123",
        type: "DEVELOPMENT",
        applicationId: "app_123",
        applicationName: "Example",
      },
      serviceAccounts: [account],
    });
    mocks.createServiceAccount.mockResolvedValue({
      serviceAccount: account,
      clientSecret: "af_svc_secret_one_time_value",
    });
  });

  it("lists service accounts for the authenticated environment", async () => {
    const response = await GET(makeRequest("GET"), context);

    expect(response.status).toBe(200);
    expect(mocks.listServiceAccounts).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
    });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("rejects unauthenticated listing requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await GET(makeRequest("GET"), context);

    expect(response.status).toBe(401);
    expect(mocks.listServiceAccounts).not.toHaveBeenCalled();
  });

  it("creates an account and returns its one-time secret without caching", async () => {
    const response = await POST(
      makeRequest("POST", JSON.stringify({
        name: "Backend worker",
        scopes: ["profile:read"],
        expiresAt: null,
      })),
      context,
    );

    expect(response.status).toBe(201);
    expect(mocks.createServiceAccount).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      name: "Backend worker",
      scopes: ["profile:read"],
      expiresAt: null,
    });

    const body = await response.json();
    expect(body.clientSecret).toBe("af_svc_secret_one_time_value");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("allows both supported scopes", async () => {
    const response = await POST(
      makeRequest("POST", JSON.stringify({
        name: "Full access worker",
        scopes: ["profile:read", "email:read"],
      })),
      context,
    );

    expect(response.status).toBe(201);
    expect(mocks.createServiceAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        scopes: ["profile:read", "email:read"],
      }),
    );
  });

  it("rejects unsupported scopes and unexpected properties", async () => {
    const unsupported = await POST(
      makeRequest("POST", JSON.stringify({
        name: "Backend worker",
        scopes: ["admin:write"],
      })),
      context,
    );

    expect(unsupported.status).toBe(400);

    const unexpected = await POST(
      makeRequest("POST", JSON.stringify({
        name: "Backend worker",
        secretHash: "attacker_value",
      })),
      context,
    );

    expect(unexpected.status).toBe(400);
    expect(mocks.createServiceAccount).not.toHaveBeenCalled();
  });

  it("rejects invalid origins before authentication or creation", async () => {
    const response = await POST(
      makeRequest("POST", JSON.stringify({
        name: "Backend worker",
      }), {
        origin: "https://attacker.example",
      }),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.createServiceAccount).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated creation requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await POST(
      makeRequest("POST", JSON.stringify({
        name: "Backend worker",
      })),
      context,
    );

    expect(response.status).toBe(401);
    expect(mocks.createServiceAccount).not.toHaveBeenCalled();
  });

  it("maps service-account permission errors to 403", async () => {
    mocks.createServiceAccount.mockRejectedValue(
      new ServiceAccountError("Management forbidden.", "FORBIDDEN"),
    );

    const response = await POST(
      makeRequest("POST", JSON.stringify({
        name: "Backend worker",
      })),
      context,
    );

    expect(response.status).toBe(403);
  });
});