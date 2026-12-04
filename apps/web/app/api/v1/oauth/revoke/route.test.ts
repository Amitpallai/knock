import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  revokeRefreshToken: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class RefreshTokenError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_INPUT"
        | "INVALID_GRANT"
        | "SESSION_REVOKED",
    ) {
      super(message);
      this.name = "RefreshTokenError";
    }
  }

  return {
    revokeRefreshToken: mocks.revokeRefreshToken,
    RefreshTokenError,
  };
});

import { POST } from "./route";
import { RefreshTokenError } from "@knock/auth-server";

const URL = "http://localhost:3000/api/v1/oauth/revoke";
const validBody = {
  client_id: "env_test_123",
  token: "r".repeat(43),
  token_type_hint: "refresh_token",
};

function jsonRequest(body: string) {
  return new NextRequest(URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

function formRequest(body: string) {
  return new NextRequest(URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.revokeRefreshToken.mockResolvedValue(true);
});

describe("POST /api/v1/oauth/revoke", () => {
  it("revokes a refresh token", async () => {
    const response = await POST(jsonRequest(JSON.stringify(validBody)));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
    expect(mocks.revokeRefreshToken).toHaveBeenCalledWith({
      environmentId: validBody.client_id,
      refreshToken: validBody.token,
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("accepts form-encoded requests", async () => {
    const response = await POST(
      formRequest(new URLSearchParams(validBody).toString()),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
    expect(mocks.revokeRefreshToken).toHaveBeenCalledOnce();
  });

  it("returns success for an unknown token", async () => {
    mocks.revokeRefreshToken.mockResolvedValue(false);

    const response = await POST(jsonRequest(JSON.stringify(validBody)));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
  });

  it("does not call refresh revocation for an access-token hint", async () => {
    const response = await POST(
      jsonRequest(JSON.stringify({
        ...validBody,
        token_type_hint: "access_token",
      })),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it("does not reveal invalid refresh-token errors", async () => {
    mocks.revokeRefreshToken.mockRejectedValue(
      new RefreshTokenError("Invalid token.", "INVALID_GRANT"),
    );

    const response = await POST(jsonRequest(JSON.stringify(validBody)));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(jsonRequest("{"));

    expect(response.status).toBe(400);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it("rejects duplicate form parameters", async () => {
    const response = await POST(
      formRequest(
        `client_id=env_test_123&token=${"r".repeat(43)}&token=another`,
      ),
    );

    expect(response.status).toBe(400);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it("rejects unexpected properties", async () => {
    const response = await POST(
      jsonRequest(JSON.stringify({
        ...validBody,
        extra: "not-allowed",
      })),
    );

    expect(response.status).toBe(400);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it("rejects missing required fields", async () => {
    const response = await POST(
      jsonRequest(JSON.stringify({
        client_id: validBody.client_id,
      })),
    );

    expect(response.status).toBe(400);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it("rejects unsupported content types", async () => {
    const request = new NextRequest(URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "token",
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it("rejects oversized declared bodies", async () => {
    const request = new NextRequest(URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": "20000",
      },
      body: JSON.stringify(validBody),
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it("returns a generic server error for unexpected service failures", async () => {
    mocks.revokeRefreshToken.mockRejectedValue(
      new Error("Sensitive internal database details"),
    );

    const response = await POST(jsonRequest(JSON.stringify(validBody)));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({});
  });
});