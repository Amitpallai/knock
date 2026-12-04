import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  redeemAuthorizationCode: vi.fn(),
  rotateRefreshToken: vi.fn(),
  issueServiceAccountAccessToken: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class AuthorizationCodeError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_INPUT"
        | "REDIRECT_URI_NOT_ALLOWED"
        | "NOT_FOUND"
        | "FORBIDDEN"
        | "INVALID_AUTHORIZATION_CODE",
    ) {
      super(message);
      this.name = "AuthorizationCodeError";
    }
  }

  class AccessTokenError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_TOKEN"
        | "SIGNING_KEY_NOT_FOUND"
        | "CONFIGURATION",
    ) {
      super(message);
      this.name = "AccessTokenError";
    }
  }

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

  class ServiceAccountError extends Error {
    constructor(
      message: string,
      public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "INVALID_CREDENTIALS",
    ) {
      super(message);
      this.name = "ServiceAccountError";
    }
  }

  return {
    redeemAuthorizationCode: mocks.redeemAuthorizationCode,
    rotateRefreshToken: mocks.rotateRefreshToken,
    issueServiceAccountAccessToken: mocks.issueServiceAccountAccessToken,
    ServiceAccountError,
    AuthorizationCodeError,
    AccessTokenError,
    RefreshTokenError,
  };
});

import { POST } from "./route";
import {
  AuthorizationCodeError,
  AccessTokenError,
  RefreshTokenError,
  ServiceAccountError,
} from "@knock/auth-server";

const URL = "http://localhost:3000/api/v1/oauth/token";

const validBody = {
  grant_type: "authorization_code",
  client_id: "env_test_123",
  code: "a".repeat(43),
  redirect_uri: "http://localhost:3000/api/auth/callback",
  code_verifier: "b".repeat(43),
};

const tokenResult = {
  accessToken: "signed.jwt.token",
  tokenType: "Bearer",
  expiresIn: 300,
  refreshToken: "r".repeat(43),
  refreshExpiresIn: 2_592_000,
  expiresAt: new Date("2026-11-18T16:00:00.000Z"),
  userId: "user_123",
};

function makeJsonRequest(
  body: string,
  extraHeaders: Record<string, string> = {},
) {
  return new NextRequest(URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...extraHeaders,
    },
    body,
  });
}

function makeFormRequest(
  body: URLSearchParams,
  extraHeaders: Record<string, string> = {},
) {
  return new NextRequest(URL, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...extraHeaders,
    },
    body: body.toString(),
  });
}

function makeStreamRequest(
  size: number,
  extraHeaders: Record<string, string> = {},
) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(size).fill(65));
      controller.close();
    },
  });

  return new NextRequest(URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...extraHeaders,
    },
    body: stream,
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

describe("POST /api/v1/oauth/token", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.redeemAuthorizationCode.mockResolvedValue(tokenResult);
    mocks.rotateRefreshToken.mockResolvedValue(tokenResult);
    mocks.issueServiceAccountAccessToken.mockResolvedValue({
      accessToken: "service.jwt.token",
      expiresIn: 300,
      scope: "profile:read",
    });
  });

  it("exchanges a valid JSON client-credentials request", async () => {
    const response = await POST(makeJsonRequest(JSON.stringify({
      grant_type: "client_credentials",
      client_id: "af_svc_test",
      client_secret: "af_svc_secret_test",
    })));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      access_token: "service.jwt.token",
      token_type: "Bearer",
      expires_in: 300,
      scope: "profile:read",
    });
    expect(mocks.issueServiceAccountAccessToken).toHaveBeenCalledWith({
      clientId: "af_svc_test",
      clientSecret: "af_svc_secret_test",
    });
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.rotateRefreshToken).not.toHaveBeenCalled();
  });

  it("exchanges a valid form-encoded client-credentials request", async () => {
    const response = await POST(makeFormRequest(new URLSearchParams({
      grant_type: "client_credentials",
      client_id: "af_svc_test",
      client_secret: "af_svc_secret_test",
    })));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      access_token: "service.jwt.token",
      token_type: "Bearer",
      expires_in: 300,
      scope: "profile:read",
    });
  });

  it("maps invalid service-account credentials to invalid_client", async () => {
    mocks.issueServiceAccountAccessToken.mockRejectedValue(
      new ServiceAccountError("Invalid credentials.", "INVALID_CREDENTIALS"),
    );

    const response = await POST(makeJsonRequest(JSON.stringify({
      grant_type: "client_credentials",
      client_id: "af_svc_test",
      client_secret: "wrong_secret",
    })));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: "invalid_client",
    });
  });

  it("rejects client-credentials requests without a client secret", async () => {
    const response = await POST(makeJsonRequest(JSON.stringify({
      grant_type: "client_credentials",
      client_id: "af_svc_test",
    })));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
    });
    expect(mocks.issueServiceAccountAccessToken).not.toHaveBeenCalled();
  });

  it("rejects browser-origin client-credentials requests", async () => {
    const response = await POST(makeJsonRequest(JSON.stringify({
      grant_type: "client_credentials",
      client_id: "af_svc_test",
      client_secret: "af_svc_secret_test",
    }), {
      origin: "https://example.com",
    }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
    });
    expect(mocks.issueServiceAccountAccessToken).not.toHaveBeenCalled();
  });
  it("exchanges a valid JSON authorization-code request", async () => {
    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      access_token: tokenResult.accessToken,
      token_type: "Bearer",
      expires_in: tokenResult.expiresIn,
      refresh_token: tokenResult.refreshToken,
      refresh_expires_in: tokenResult.refreshExpiresIn,
    });

    expect(mocks.redeemAuthorizationCode).toHaveBeenCalledWith({
      environmentId: validBody.client_id,
      code: validBody.code,
      redirectUri: validBody.redirect_uri,
      codeVerifier: validBody.code_verifier,
    });
  });

  it("exchanges a valid form-encoded authorization-code request", async () => {
    const response = await POST(
      makeFormRequest(
        new URLSearchParams(validBody),
      ),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      access_token: tokenResult.accessToken,
      token_type: "Bearer",
      expires_in: tokenResult.expiresIn,
      refresh_token: tokenResult.refreshToken,
      refresh_expires_in: tokenResult.refreshExpiresIn,
    });

    expect(mocks.redeemAuthorizationCode).toHaveBeenCalledOnce();
  });

  it("rotates a valid refresh token", async () => {
    const refreshBody = {
      grant_type: "refresh_token",
      client_id: "env_test_123",
      refresh_token: "r".repeat(43),
    };

    const response = await POST(
      makeJsonRequest(JSON.stringify(refreshBody)),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      access_token: tokenResult.accessToken,
      token_type: "Bearer",
      expires_in: tokenResult.expiresIn,
      refresh_token: tokenResult.refreshToken,
      refresh_expires_in: tokenResult.refreshExpiresIn,
    });

    expect(mocks.rotateRefreshToken).toHaveBeenCalledWith({
      environmentId: refreshBody.client_id,
      refreshToken: refreshBody.refresh_token,
    });
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("maps invalid refresh tokens to invalid_grant", async () => {
    mocks.rotateRefreshToken.mockRejectedValue(
      new RefreshTokenError("Invalid refresh token.", "INVALID_GRANT"),
    );

    const response = await POST(
      makeJsonRequest(JSON.stringify({
        grant_type: "refresh_token",
        client_id: "env_test_123",
        refresh_token: "r".repeat(43),
      })),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_grant",
    });
  });

  it("rejects malformed refresh-token requests", async () => {
    const response = await POST(
      makeJsonRequest(JSON.stringify({
        grant_type: "refresh_token",
        client_id: "env_test_123",
        refresh_token: "too-short",
      })),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
    });
    expect(mocks.rotateRefreshToken).not.toHaveBeenCalled();
  });

  it("does not require an Origin header for server-to-server exchange", async () => {
    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(200);
  });

  it.each([
    ["missing client ID", { ...validBody, client_id: "" }],
    ["missing code", { ...validBody, code: "" }],
    ["missing redirect URI", { ...validBody, redirect_uri: "" }],
    ["invalid verifier", { ...validBody, code_verifier: "short" }],
    ["wrong grant type", { ...validBody, grant_type: "client_credentials" }],
  ])("rejects %s", async (_label, body) => {
    const response = await POST(
      makeJsonRequest(JSON.stringify(body)),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
    });
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects unexpected JSON properties", async () => {
    const response = await POST(
      makeJsonRequest(
        JSON.stringify({
          ...validBody,
          client_secret: "unexpected",
        }),
      ),
    );

    expect(response.status).toBe(400);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(
      makeJsonRequest("{invalid-json"),
    );

    expect(response.status).toBe(400);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects an empty request body", async () => {
    const request = new NextRequest(URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects unsupported content types", async () => {
    const response = await POST(
      new NextRequest(URL, {
        method: "POST",
        headers: {
          "content-type": "text/plain",
        },
        body: "invalid",
      }),
    );

    expect(response.status).toBe(415);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects duplicate form parameters", async () => {
    const body = new URLSearchParams();
    body.append("grant_type", "authorization_code");
    body.append("client_id", validBody.client_id);
    body.append("client_id", "env_attacker");
    body.append("code", validBody.code);
    body.append("redirect_uri", validBody.redirect_uri);
    body.append("code_verifier", validBody.code_verifier);

    const response = await POST(makeFormRequest(body));

    expect(response.status).toBe(400);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects unexpected form parameters", async () => {
    const body = new URLSearchParams(validBody);
    body.set("client_secret", "unexpected");

    const response = await POST(makeFormRequest(body));

    expect(response.status).toBe(400);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects invalid Content-Length headers", async () => {
    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody), {
        "content-length": "invalid",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects declared oversized request bodies", async () => {
    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody), {
        "content-length": String(16 * 1024 + 1),
      }),
    );

    expect(response.status).toBe(413);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects oversized streamed request bodies", async () => {
    const response = await POST(
      makeStreamRequest(16 * 1024 + 1),
    );

    expect(response.status).toBe(413);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
  });
  it("rejects oversized streamed requests with an Origin header", async () => {
    const response = await POST(
      makeStreamRequest(16 * 1024 + 1, {
        origin: "https://example.com",
      }),
    );

    expect(response.status).toBe(413);
    expect(mocks.redeemAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.issueServiceAccountAccessToken).not.toHaveBeenCalled();
  });

  it("exchanges client credentials using HTTP Basic authentication", async () => {
    const authorization = `Basic ${Buffer.from(
      "af_svc_test:af_svc_secret_test",
    ).toString("base64")}`;

    const response = await POST(
      makeJsonRequest(JSON.stringify({
        grant_type: "client_credentials",
      }), {
        authorization,
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.issueServiceAccountAccessToken).toHaveBeenCalledWith({
      clientId: "af_svc_test",
      clientSecret: "af_svc_secret_test",
    });
  });

  it("rejects malformed HTTP Basic credentials", async () => {
    const response = await POST(
      makeJsonRequest(JSON.stringify({
        grant_type: "client_credentials",
      }), {
        authorization: "Basic !!!",
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: "invalid_client",
    });
    expect(mocks.issueServiceAccountAccessToken).not.toHaveBeenCalled();
  });

  it("rejects mixed HTTP Basic and body client credentials", async () => {
    const authorization = `Basic ${Buffer.from(
      "af_svc_test:af_svc_secret_test",
    ).toString("base64")}`;

    const response = await POST(
      makeJsonRequest(JSON.stringify({
        grant_type: "client_credentials",
        client_id: "af_svc_test",
        client_secret: "af_svc_secret_test",
      }), {
        authorization,
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
    });
    expect(mocks.issueServiceAccountAccessToken).not.toHaveBeenCalled();
  });


  it("maps invalid authorization codes to invalid_grant", async () => {
    mocks.redeemAuthorizationCode.mockRejectedValue(
      new AuthorizationCodeError(
        "Authorization code invalid.",
        "INVALID_AUTHORIZATION_CODE",
      ),
    );

    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "invalid_grant",
      error_description:
        "The authorization code is invalid, expired, already used, or does not match the PKCE verifier and redirect URI.",
    });
  });

  it("maps invalid service input to invalid_request", async () => {
    mocks.redeemAuthorizationCode.mockRejectedValue(
      new AuthorizationCodeError(
        "Invalid exchange input.",
        "INVALID_INPUT",
      ),
    );

    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "invalid_request",
    });
  });

  it("maps missing signing keys to 503", async () => {
    mocks.redeemAuthorizationCode.mockRejectedValue(
      new AccessTokenError(
        "Signing key missing.",
        "SIGNING_KEY_NOT_FOUND",
      ),
    );

    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: "server_error",
    });
  });

  it("maps signing configuration errors to 503", async () => {
    mocks.redeemAuthorizationCode.mockRejectedValue(
      new AccessTokenError(
        "Signing configuration invalid.",
        "CONFIGURATION",
      ),
    );

    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(503);
  });

  it("returns a generic response for unexpected errors", async () => {
    mocks.redeemAuthorizationCode.mockRejectedValue(
      new Error("Sensitive internal database details"),
    );

    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(500);

    const body = await response.json();

    expect(body).toEqual({
      error: "server_error",
      error_description:
        "An unexpected error occurred during token exchange.",
    });

    expect(JSON.stringify(body)).not.toContain(
      "Sensitive internal database details",
    );
  });

  it("sets no-store headers on successful responses", async () => {
    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("sets no-store headers on error responses", async () => {
    mocks.redeemAuthorizationCode.mockRejectedValue(
      new AuthorizationCodeError(
        "Invalid code.",
        "INVALID_AUTHORIZATION_CODE",
      ),
    );

    const response = await POST(
      makeJsonRequest(JSON.stringify(validBody)),
    );

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });
});