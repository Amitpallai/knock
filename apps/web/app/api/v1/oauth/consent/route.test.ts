import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createAuthorizationCode: vi.fn(),
  validateSession: vi.fn(),
  validateHostedOAuthRequest: vi.fn(),
  createOAuthCallbackUrl: vi.fn(),
  createOAuthErrorCallbackUrl: vi.fn(),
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

  return {
    AuthorizationCodeError,
    createAuthorizationCode: mocks.createAuthorizationCode,
    validateSession: mocks.validateSession,
  };
});

vi.mock("@/lib/hosted-oauth", () => {
  class HostedOAuthRequestError extends Error {
    constructor(message = "Invalid OAuth request.") {
      super(message);
      this.name = "HostedOAuthRequestError";
    }
  }

  return {
    HostedOAuthRequestError,
    validateHostedOAuthRequest: mocks.validateHostedOAuthRequest,
    createOAuthCallbackUrl: mocks.createOAuthCallbackUrl,
    createOAuthErrorCallbackUrl: mocks.createOAuthErrorCallbackUrl,
  };
});

import { POST } from "./route";
import {
  AuthorizationCodeError,
} from "@knock/auth-server";
import {
  HostedOAuthRequestError,
} from "@/lib/hosted-oauth";

const URL = "http://localhost:3000/api/v1/oauth/consent";
const ORIGIN = "http://localhost:3000";
const CALLBACK = "http://localhost:3000/api/auth/callback";
const CODE_CHALLENGE = "a".repeat(43);

const validBody = {
  decision: "approve",
  response_type: "code",
  client_id: "env_test_123",
  redirect_uri: CALLBACK,
  state: "state_test_123",
  code_challenge: CODE_CHALLENGE,
  code_challenge_method: "S256",
  scope: "profile:read email:read",
};

const context = {
  environmentId: "env_test_123",
  environmentName: "Development",
  applicationName: "Test Application",
  redirectUri: CALLBACK,
  state: "state_test_123",
  codeChallenge: CODE_CHALLENGE,
  scopes: ["profile:read", "email:read"],
};

const session = {
  id: "session_123",
  userId: "user_123",
  user: {
    emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
  },
};

const authorization = {
  code: "authorization_code_test",
};

function makeRequest(
  body: string,
  options: {
    origin?: string;
    contentType?: string;
    cookie?: string;
    contentLength?: string;
  } = {},
) {
  const headers = new Headers();

  if (options.origin !== undefined) {
    headers.set("origin", options.origin);
  }

  if (options.contentType !== undefined) {
    headers.set("content-type", options.contentType);
  } else {
    headers.set("content-type", "application/json");
  }

  if (options.cookie) {
    headers.set("cookie", options.cookie);
  }

  if (options.contentLength !== undefined) {
    headers.set("content-length", options.contentLength);
  }

  return new NextRequest(URL, {
    method: "POST",
    headers,
    body,
  });
}

describe("POST /api/v1/oauth/consent", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.validateHostedOAuthRequest.mockResolvedValue(context);
    mocks.validateSession.mockResolvedValue(session);
    mocks.createAuthorizationCode.mockResolvedValue(authorization);

    mocks.createOAuthCallbackUrl.mockReturnValue(
      `${CALLBACK}?code=authorization_code_test&state=state_test_123`,
    );

    mocks.createOAuthErrorCallbackUrl.mockReturnValue(
      `${CALLBACK}?error=access_denied&state=state_test_123`,
    );
  });

  it("approves a valid request and creates an authorization code", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        cookie: "knock_session=session_token_test",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      redirectTo:
        `${CALLBACK}?code=authorization_code_test&state=state_test_123`,
    });

    expect(mocks.validateHostedOAuthRequest).toHaveBeenCalledWith({
      responseType: "code",
      clientId: validBody.client_id,
      redirectUri: validBody.redirect_uri,
      state: validBody.state,
      codeChallenge: validBody.code_challenge,
      codeChallengeMethod: "S256",
      scope: validBody.scope,
    });

    expect(mocks.validateSession).toHaveBeenCalledWith(
      "session_token_test",
      context.environmentId,
    );

    expect(mocks.createAuthorizationCode).toHaveBeenCalledWith({
      environmentId: context.environmentId,
      userId: session.userId,
      sessionId: session.id,
      redirectUri: context.redirectUri,
      codeChallenge: context.codeChallenge,
      scopes: context.scopes,
    });

    expect(mocks.createOAuthCallbackUrl).toHaveBeenCalledWith(
      context,
      authorization.code,
    );

    expect(mocks.createOAuthErrorCallbackUrl).not.toHaveBeenCalled();
  });

  it("rejects OAuth approval when the user's email is unverified", async () => {
    mocks.validateSession.mockResolvedValue({
      ...session,
      user: {
        emailVerifiedAt: null,
      },
    });

    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        cookie: "knock_session=session_token_test",
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: "EMAIL_VERIFICATION_REQUIRED",
    });

    expect(mocks.validateSession).toHaveBeenCalledOnce();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.createOAuthCallbackUrl).not.toHaveBeenCalled();
  });

  it("denies authorization without requiring a session", async () => {
    const body = {
      ...validBody,
      decision: "deny",
    };

    mocks.validateSession.mockResolvedValue(null);

    const response = await POST(
      makeRequest(JSON.stringify(body), {
        origin: ORIGIN,
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      redirectTo:
        `${CALLBACK}?error=access_denied&state=state_test_123`,
    });

    expect(mocks.validateHostedOAuthRequest).toHaveBeenCalledOnce();
    expect(mocks.createOAuthErrorCallbackUrl).toHaveBeenCalledWith(
      context,
      "access_denied",
    );

    expect(mocks.validateSession).not.toHaveBeenCalled();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.createOAuthCallbackUrl).not.toHaveBeenCalled();
  });

  it("preserves the original state when denying authorization", async () => {
    const body = {
      ...validBody,
      decision: "deny",
      state: "original_state_value",
    };

    mocks.validateHostedOAuthRequest.mockResolvedValue({
      ...context,
      state: "original_state_value",
    });

    const response = await POST(
      makeRequest(JSON.stringify(body), {
        origin: ORIGIN,
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.createOAuthErrorCallbackUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        state: "original_state_value",
      }),
      "access_denied",
    );
  });

  it("rejects approval without a session cookie", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
      }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: "Your session has expired. Please sign in again.",
    });

    expect(mocks.validateSession).not.toHaveBeenCalled();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects approval when the session is invalid", async () => {
    mocks.validateSession.mockResolvedValue(null);

    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        cookie: "knock_session=invalid_session",
      }),
    );

    expect(response.status).toBe(401);
    expect(mocks.validateSession).toHaveBeenCalledOnce();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects requests without an Origin header", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(403);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: "https://attacker.example",
      }),
    );

    expect(response.status).toBe(403);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects unsupported content types", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        contentType: "text/plain",
      }),
    );

    expect(response.status).toBe(415);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(
      makeRequest("{invalid-json", {
        origin: ORIGIN,
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
  });

  it("rejects unexpected request properties", async () => {
    const response = await POST(
      makeRequest(
        JSON.stringify({
          ...validBody,
          client_secret: "unexpected",
        }),
        { origin: ORIGIN },
      ),
    );

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
  });

  it.each([
    ["missing decision", { ...validBody, decision: undefined }],
    ["invalid decision", { ...validBody, decision: "maybe" }],
    ["invalid response type", { ...validBody, response_type: "token" }],
    ["missing client ID", { ...validBody, client_id: "" }],
    ["missing callback", { ...validBody, redirect_uri: "" }],
    ["missing state", { ...validBody, state: "" }],
    ["invalid challenge", { ...validBody, code_challenge: "short" }],
    [
      "unsupported challenge method",
      { ...validBody, code_challenge_method: "plain" },
    ],
    ["invalid scope type", { ...validBody, scope: 123 }],
  ])("rejects %s", async (_label, body) => {
    const response = await POST(
      makeRequest(JSON.stringify(body), {
        origin: ORIGIN,
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects invalid callbacks and unknown scopes", async () => {
    mocks.validateHostedOAuthRequest.mockRejectedValue(
      new HostedOAuthRequestError("Invalid callback or scope."),
    );

    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "This authorization request is invalid or expired.",
    });

    expect(mocks.validateSession).not.toHaveBeenCalled();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects invalid Content-Length headers", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        contentLength: "invalid",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
  });

  it("rejects declared oversized request bodies", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        contentLength: String(16 * 1024 + 1),
      }),
    );

    expect(response.status).toBe(413);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
  });

  it("maps authorization service forbidden errors to 403", async () => {
    mocks.createAuthorizationCode.mockRejectedValue(
      new AuthorizationCodeError("Forbidden.", "FORBIDDEN"),
    );

    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        cookie: "knock_session=session_token_test",
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: "Unable to complete this authorization request.",
    });
  });

  it("does not expose unexpected internal errors", async () => {
    mocks.createAuthorizationCode.mockRejectedValue(
      new Error("Sensitive database connection information"),
    );

    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        cookie: "knock_session=session_token_test",
      }),
    );

    expect(response.status).toBe(500);

    const result = await response.json();

    expect(result).toEqual({
      error: "Unable to complete authorization. Please try again.",
    });

    expect(JSON.stringify(result)).not.toContain(
      "Sensitive database connection information",
    );
  });

  it("sets no-store headers on successful responses", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: ORIGIN,
        cookie: "knock_session=session_token_test",
      }),
    );

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("sets no-store headers on error responses", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: "https://attacker.example",
      }),
    );

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });
});