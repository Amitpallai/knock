import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  updateWebhookEndpoint: vi.fn(),
  deleteWebhookEndpoint: vi.fn(),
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
    updateWebhookEndpoint: mocks.updateWebhookEndpoint,
    deleteWebhookEndpoint: mocks.deleteWebhookEndpoint,
    WebhookEndpointError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { PATCH, DELETE } from "./route";
import { WebhookEndpointError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/environments/env_123/webhooks/wh_123";

const context = {
  params: Promise.resolve({
    environmentId: "env_123",
    endpointId: "wh_123",
  }),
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

describe("Individual webhook endpoint routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.Knock_DASHBOARD_ORIGIN = "http://localhost:3000";
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.updateWebhookEndpoint.mockResolvedValue({
      id: "wh_123",
      url: "https://new.example.com/hooks",
      enabled: false,
    });
    mocks.deleteWebhookEndpoint.mockResolvedValue({
      id: "wh_123",
      deleted: true,
    });
  });

  it("updates only the requested endpoint in the requested environment", async () => {
    const response = await PATCH(
      makeRequest("PATCH", JSON.stringify({
        url: "https://new.example.com/hooks",
        enabled: false,
      })),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.updateWebhookEndpoint).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "wh_123",
      url: "https://new.example.com/hooks",
      enabled: false,
    });
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("rejects invalid origins before authentication or service calls", async () => {
    const response = await PATCH(
      makeRequest("PATCH", JSON.stringify({ enabled: false }), {
        origin: "https://attacker.example",
      }),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.updateWebhookEndpoint).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated updates", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await PATCH(
      makeRequest("PATCH", JSON.stringify({ enabled: false })),
      context,
    );

    expect(response.status).toBe(401);
    expect(mocks.updateWebhookEndpoint).not.toHaveBeenCalled();
  });

  it("rejects unexpected update properties", async () => {
    const response = await PATCH(
      makeRequest("PATCH", JSON.stringify({
        enabled: false,
        environmentId: "another_environment",
        secretHash: "attacker_value",
      })),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.updateWebhookEndpoint).not.toHaveBeenCalled();
  });

  it("rejects empty update objects", async () => {
    const response = await PATCH(
      makeRequest("PATCH", JSON.stringify({})),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.updateWebhookEndpoint).not.toHaveBeenCalled();
  });

  it("deletes the endpoint using both route identifiers", async () => {
    const response = await DELETE(makeRequest("DELETE"), context);

    expect(response.status).toBe(200);
    expect(mocks.deleteWebhookEndpoint).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "wh_123",
    });
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("rejects invalid-origin deletion requests", async () => {
    const response = await DELETE(
      makeRequest("DELETE", undefined, {
        origin: "https://attacker.example",
      }),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.deleteWebhookEndpoint).not.toHaveBeenCalled();
  });

  it("maps missing endpoints to 404", async () => {
    mocks.deleteWebhookEndpoint.mockRejectedValue(
      new WebhookEndpointError("Endpoint not found.", "NOT_FOUND"),
    );

    const response = await DELETE(makeRequest("DELETE"), context);

    expect(response.status).toBe(404);
  });
});