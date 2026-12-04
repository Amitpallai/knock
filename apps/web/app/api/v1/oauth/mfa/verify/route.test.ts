import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(),
  verifyMfaChallenge: vi.fn(),
  validateHostedOAuthRequest: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class MfaError extends Error {
    constructor(
      message: string,
      public readonly code: string,
    ) {
      super(message);
      this.name = "MfaError";
    }
  }

  return {
    MfaError,
    createSession: mocks.createSession,
    verifyMfaChallenge: mocks.verifyMfaChallenge,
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
  };
});

import { POST } from "./route";
import { MfaError } from "@knock/auth-server";
import { HostedOAuthRequestError } from "@/lib/hosted-oauth";

const URL = "http://localhost:3000/api/v1/oauth/mfa/verify";
const ORIGIN = "http://localhost:3000";
const CALLBACK = "http://localhost:4000/api/auth/callback";
const ENVIRONMENT_ID = "env_test_123";
const USER_ID = "user_test_123";
const CHALLENGE_TOKEN = "A".repeat(43);
const CODE_CHALLENGE = "a".repeat(43);

const validContext = {
  environmentId: ENVIRONMENT_ID,
  environmentName: "Development",
  applicationName: "Test Application",
  redirectUri: CALLBACK,
  state: "state_test_123",
  codeChallenge: CODE_CHALLENGE,
  scopes: ["profile:read", "email:read"],
};

const validBody = {
  challengeToken: CHALLENGE_TOKEN,
  code: "123456",
};

const verified = {
  userId: USER_ID,
  environmentId: ENVIRONMENT_ID,
  context: validContext,
};

const session = {
  token: "session_token_test",
  session: {
    expiresAt: new Date("2027-01-01T00:00:00.000Z"),
  },
};

function makeRequest(
  body: string,
  options: {
    origin?: string | null;
    contentType?: string;
    contentLength?: string;
    cookie?: string;
  } = {},
) {
  const headers = new Headers();

  if (options.origin !== null) {
    headers.set("origin", options.origin ?? ORIGIN);
  }

  headers.set("content-type", options.contentType ?? "application/json");

  if (options.contentLength !== undefined) {
    headers.set("content-length", options.contentLength);
  }

  headers.set("user-agent", "Knock test browser");
  headers.set("x-forwarded-for", "127.0.0.1");
  if (options.cookie) {
    headers.set("cookie", options.cookie);
  }

  return new NextRequest(URL, {
    method: "POST",
    headers,
    body,
  });
}

function post(body: unknown = validBody) {
  return POST(makeRequest(JSON.stringify(body)));
}

describe("POST /api/v1/oauth/mfa/verify", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.verifyMfaChallenge.mockResolvedValue(verified);
    mocks.validateHostedOAuthRequest.mockResolvedValue(validContext);
    mocks.createSession.mockResolvedValue(session);
  });

  it("verifies the second factor before creating a session", async () => {
    const response = await post();

    expect(response.status).toBe(200);

    const result = await response.json();

    expect(result.redirectTo).toContain("/oauth/authorize?");
    expect(result.redirectTo).toContain(
      "client_id=" + encodeURIComponent(ENVIRONMENT_ID),
    );
    expect(result.redirectTo).toContain(
      "redirect_uri=" + encodeURIComponent(CALLBACK),
    );
    expect(result.redirectTo).toContain("state=state_test_123");

    expect(mocks.verifyMfaChallenge).toHaveBeenCalledWith({
      challengeToken: CHALLENGE_TOKEN,
      code: "123456",
    });

    expect(mocks.validateHostedOAuthRequest).toHaveBeenCalledWith({
      responseType: "code",
      clientId: ENVIRONMENT_ID,
      redirectUri: CALLBACK,
      state: "state_test_123",
      codeChallenge: CODE_CHALLENGE,
      codeChallengeMethod: "S256",
      scope: "profile:read email:read",
    });

    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENVIRONMENT_ID,
        userId: USER_ID,
        ipAddress: "127.0.0.1",
        userAgent: "Knock test browser",
      }),
    );

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("knock_session=session_token_test");
    expect(setCookie).toContain("knock_mfa_challenge=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("accepts the HttpOnly passwordless MFA challenge cookie", async () => {
    const response = await POST(
      makeRequest(JSON.stringify({ code: "123456" }), {
        cookie: `knock_mfa_challenge=${CHALLENGE_TOKEN}`,
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.verifyMfaChallenge).toHaveBeenCalledWith({
      challengeToken: CHALLENGE_TOKEN,
      code: "123456",
    });
    expect(response.headers.get("set-cookie")).toContain(
      "knock_mfa_challenge=",
    );
  });

  it("rejects requests without an origin", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), { origin: null }),
    );

    expect(response.status).toBe(403);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: "https://attacker.example",
      }),
    );

    expect(response.status).toBe(403);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(makeRequest("{invalid-json"));

    expect(response.status).toBe(400);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects an invalid content length", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        contentLength: "5000",
      }),
    );

    expect(response.status).toBe(413);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
  });

  it("rejects malformed challenge input", async () => {
    const response = await post({
      challengeToken: "short",
      code: "123456",
    });

    expect(response.status).toBe(400);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects unexpected request fields", async () => {
    const response = await post({
      ...validBody,
      redirectUri: CALLBACK,
    });

    expect(response.status).toBe(400);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("maps an invalid second factor to HTTP 401", async () => {
    mocks.verifyMfaChallenge.mockRejectedValue(
      new MfaError("Invalid verification code.", "INVALID_CODE"),
    );

    const response = await post();

    expect(response.status).toBe(401);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("maps an MFA rate limit to HTTP 429", async () => {
    mocks.verifyMfaChallenge.mockRejectedValue(
      new MfaError("Too many attempts.", "RATE_LIMITED"),
    );

    const response = await post();

    expect(response.status).toBe(429);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects missing or invalid stored OAuth context", async () => {
    mocks.verifyMfaChallenge.mockResolvedValue({
      ...verified,
      context: null,
    });

    const response = await post();

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects a challenge and stored-context environment mismatch", async () => {
    mocks.verifyMfaChallenge.mockResolvedValue({
      ...verified,
      environmentId: "another_environment",
    });

    const response = await post();

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("revalidates the OAuth callback before creating a session", async () => {
    mocks.validateHostedOAuthRequest.mockRejectedValue(
      new HostedOAuthRequestError(),
    );

    const response = await post();

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("does not create a session when challenge verification fails", async () => {
    mocks.verifyMfaChallenge.mockRejectedValue(
      new MfaError("Invalid challenge.", "INVALID_CHALLENGE"),
    );

    const response = await post();

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("returns a generic server error if session creation fails", async () => {
    mocks.createSession.mockRejectedValue(new Error("database failure"));

    const response = await post();

    expect(response.status).toBe(500);
  });

  it("rejects oversized bodies even when Content-Length is absent", async () => {
    const response = await POST(
      makeRequest(JSON.stringify({ code: "1".repeat(5000) })),
    );

    expect(response.status).toBe(413);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });});
