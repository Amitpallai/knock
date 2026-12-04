import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  rotateWebhookSecret: vi.fn(),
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
    rotateWebhookSecret: mocks.rotateWebhookSecret,
    WebhookEndpointError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { POST } from "./route";
import { WebhookEndpointError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/environments/env_123/webhooks/wh_123/rotate-secret";

const context = {
  params: Promise.resolve({
    environmentId: "env_123",
    endpointId: "wh_123",
  }),
};

function makeRequest(origin = "http://localhost:3000") {
  return new NextRequest(URL, {
    method: "POST",
    headers: { origin },
  });
}

describe("POST webhook secret rotation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.Knock_DASHBOARD_ORIGIN = "http://localhost:3000";
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.rotateWebhookSecret.mockResolvedValue({
      endpointId: "wh_123",
      secret: "whsec_rotated_one_time_secret",
      secretVersion: 2,
    });
  });

  it("rotates the secret for the requested endpoint and disables caching", async () => {
    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(200);
    expect(mocks.rotateWebhookSecret).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "wh_123",
    });

    const body = await response.json();
    expect(body.secret).toBe("whsec_rotated_one_time_secret");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("rejects invalid origins before authentication or rotation", async () => {
    const response = await POST(
      makeRequest("https://attacker.example"),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.rotateWebhookSecret).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated rotation requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(401);
    expect(mocks.rotateWebhookSecret).not.toHaveBeenCalled();
  });

  it("maps missing endpoints to 404", async () => {
    mocks.rotateWebhookSecret.mockRejectedValue(
      new WebhookEndpointError("Endpoint not found.", "NOT_FOUND"),
    );

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(404);
  });

  it("maps configuration failures to 503", async () => {
    mocks.rotateWebhookSecret.mockRejectedValue(
      new WebhookEndpointError("Encryption is not configured.", "CONFIGURATION"),
    );

    const response = await POST(makeRequest(), context);

    expect(response.status).toBe(503);
  });
});