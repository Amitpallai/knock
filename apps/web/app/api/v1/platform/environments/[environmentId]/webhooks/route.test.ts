import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createWebhookEndpoint: vi.fn(),
  listWebhookEndpoints: vi.fn(),
  getPlatformUser: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class WebhookEndpointError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_INPUT"
        | "NOT_FOUND"
        | "FORBIDDEN"
        | "CONFIGURATION",
    ) {
      super(message);
      this.name = "WebhookEndpointError";
    }
  }

  return {
    createWebhookEndpoint: mocks.createWebhookEndpoint,
    listWebhookEndpoints: mocks.listWebhookEndpoints,
    WebhookEndpointError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { GET, POST } from "./route";
import { WebhookEndpointError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/environments/env_123/webhooks";

const context = {
  params: Promise.resolve({ environmentId: "env_123" }),
};

const endpoint = {
  id: "wh_123",
  url: "https://example.com/webhooks",
  enabled: true,
  secretVersion: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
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

describe("Webhook collection routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.Knock_DASHBOARD_ORIGIN = "http://localhost:3000";
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.listWebhookEndpoints.mockResolvedValue({ endpoints: [endpoint] });
    mocks.createWebhookEndpoint.mockResolvedValue({
      endpoint,
      secret: "whsec_one_time_secret",
    });
  });

  it("lists endpoints for the authenticated user and environment", async () => {
    const response = await GET(makeRequest("GET"), context);

    expect(response.status).toBe(200);
    expect(mocks.listWebhookEndpoints).toHaveBeenCalledWith({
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
    expect(mocks.listWebhookEndpoints).not.toHaveBeenCalled();
  });

  it("creates an endpoint and returns its one-time secret without caching", async () => {
    const response = await POST(
      makeRequest("POST", JSON.stringify({
        url: "https://example.com/webhooks",
      })),
      context,
    );

    expect(response.status).toBe(201);
    expect(mocks.createWebhookEndpoint).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      url: "https://example.com/webhooks",
    });

    const body = await response.json();
    expect(body.secret).toBe("whsec_one_time_secret");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("rejects invalid origins before authentication or service calls", async () => {
    const response = await POST(
      makeRequest("POST", JSON.stringify({
        url: "https://example.com/webhooks",
      }), {
        origin: "https://attacker.example",
      }),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.createWebhookEndpoint).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated creation requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await POST(
      makeRequest("POST", JSON.stringify({
        url: "https://example.com/webhooks",
      })),
      context,
    );

    expect(response.status).toBe(401);
    expect(mocks.createWebhookEndpoint).not.toHaveBeenCalled();
  });

  it("rejects unexpected properties in creation requests", async () => {
    const response = await POST(
      makeRequest("POST", JSON.stringify({
        url: "https://example.com/webhooks",
        enabled: false,
        secret: "attacker-controlled",
      })),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.createWebhookEndpoint).not.toHaveBeenCalled();
  });

  it("maps endpoint service errors to the correct status", async () => {
    mocks.createWebhookEndpoint.mockRejectedValue(
      new WebhookEndpointError("Endpoint forbidden.", "FORBIDDEN"),
    );

    const response = await POST(
      makeRequest("POST", JSON.stringify({
        url: "https://example.com/webhooks",
      })),
      context,
    );

    expect(response.status).toBe(403);
  });
});