import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(),
  verifyMfaChallenge: vi.fn(),
  validateHostedOAuthRequest: vi.fn(),
  createOAuthAuthorizeUrl: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class MfaError extends Error {
    constructor(message = "Invalid MFA challenge.") {
      super(message);
      this.name = "MfaError";
    }
  }

  class RateLimitExceededError extends Error {
    constructor(message = "Rate limited.") {
      super(message);
      this.name = "RateLimitExceededError";
    }
  }

  return {
    MfaError,
    RateLimitExceededError,
    createSession: mocks.createSession,
    verifyMfaChallenge: mocks.verifyMfaChallenge,
  };
});

vi.mock("@/lib/hosted-oauth", () => ({
  createOAuthAuthorizeUrl: mocks.createOAuthAuthorizeUrl,
  validateHostedOAuthRequest: mocks.validateHostedOAuthRequest,
}));

import { POST } from "./route";
import {
  MfaError,
  RateLimitExceededError,
} from "@knock/auth-server";

const URL = "http://localhost:3000/api/v1/oauth/social/mfa/verify";
const ORIGIN = "http://localhost:3000";
const ENVIRONMENT_ID = "env_social_test";
const USER_ID = "user_social_test";
const MFA_COOKIE = "knock_social_mfa";
const CHALLENGE_TOKEN = "A".repeat(43);
const CALLBACK = "http://localhost:4000/api/auth/callback";
const CODE_CHALLENGE = "a".repeat(43);

const validContext = {
  environmentId: ENVIRONMENT_ID,
  environmentName: "Development",
  applicationName: "Social Test App",
  redirectUri: CALLBACK,
  state: "oauth_state_123",
  codeChallenge: CODE_CHALLENGE,
  scopes: ["profile:read", "email:read"],
};

const verified = {
  userId: USER_ID,
  environmentId: ENVIRONMENT_ID,
  context: validContext,
};

const session = {
  token: "social_session_token",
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
    cookie?: string | null;
  } = {},
) {
  const headers = new Headers();

  if (options.origin !== null) {
    headers.set("origin", options.origin ?? ORIGIN);
  }

  headers.set(
    "content-type",
    options.contentType ?? "application/json",
  );

  if (options.contentLength !== undefined) {
    headers.set("content-length", options.contentLength);
  }

  if (options.cookie !== null) {
    headers.set(
      "cookie",
      options.cookie ?? `${MFA_COOKIE}=${CHALLENGE_TOKEN}`,
    );
  }

  headers.set("user-agent", "Knock social MFA test");
  headers.set("x-forwarded-for", "127.0.0.1");

  return new NextRequest(URL, {
    method: "POST",
    headers,
    body,
  });
}

function post(body: unknown = { code: "123456" }) {
  return POST(makeRequest(JSON.stringify(body)));
}

describe("POST /api/v1/oauth/social/mfa/verify", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.verifyMfaChallenge.mockResolvedValue(verified);
    mocks.validateHostedOAuthRequest.mockResolvedValue(validContext);
    mocks.createSession.mockResolvedValue(session);
    mocks.createOAuthAuthorizeUrl.mockReturnValue(
      "http://localhost:3000/oauth/authorize?state=oauth_state_123",
    );
  });

  it("verifies the challenge and OAuth context before creating a session", async () => {
    const response = await post();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      redirectTo:
        "http://localhost:3000/oauth/authorize?state=oauth_state_123",
    });

    expect(mocks.verifyMfaChallenge).toHaveBeenCalledWith({
      challengeToken: CHALLENGE_TOKEN,
      code: "123456",
    });

    expect(mocks.validateHostedOAuthRequest).toHaveBeenCalledWith({
      responseType: "code",
      clientId: ENVIRONMENT_ID,
      redirectUri: CALLBACK,
      state: "oauth_state_123",
      codeChallenge: CODE_CHALLENGE,
      codeChallengeMethod: "S256",
      scope: "profile:read email:read",
    });

    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENVIRONMENT_ID,
        userId: USER_ID,
        ipAddress: "127.0.0.1",
        userAgent: "Knock social MFA test",
      }),
    );

    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("knock_session=social_session_token");
    expect(cookie).toContain("knock_social_mfa=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("rejects a missing Origin header", async () => {
    const response = await POST(
      makeRequest(JSON.stringify({ code: "123456" }), {
        origin: null,
      }),
    );

    expect(response.status).toBe(403);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects a mismatched Origin header", async () => {
    const response = await POST(
      makeRequest(JSON.stringify({ code: "123456" }), {
        origin: "https://attacker.example",
      }),
    );

    expect(response.status).toBe(403);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
  });

  it("rejects non-JSON requests", async () => {
    const response = await POST(
      makeRequest("code=123456", {
        contentType: "application/x-www-form-urlencoded",
      }),
    );

    expect(response.status).toBe(415);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
  });

  it("rejects oversized request bodies", async () => {
    const response = await POST(
      makeRequest(JSON.stringify({ code: "123456" }), {
        contentLength: "4097",
      }),
    );

    expect(response.status).toBe(413);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
  });

  it("rejects requests without the HttpOnly challenge cookie", async () => {
    const response = await POST(
      makeRequest(JSON.stringify({ code: "123456" }), {
        cookie: null,
      }),
    );

    expect(response.status).toBe(401);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects malformed challenge cookie values", async () => {
    const response = await POST(
      makeRequest(JSON.stringify({ code: "123456" }), {
        cookie: `${MFA_COOKIE}=invalid-token`,
      }),
    );

    expect(response.status).toBe(401);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(makeRequest("{"));

    expect(response.status).toBe(400);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
  });

  it("rejects extra request fields", async () => {
    const response = await post({
      code: "123456",
      challengeToken: CHALLENGE_TOKEN,
    });

    expect(response.status).toBe(400);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
  });

  it("maps invalid MFA proofs to 401 without creating a session", async () => {
    mocks.verifyMfaChallenge.mockRejectedValue(
      new MfaError("Invalid proof.", "INVALID_CODE"),
    );

    const response = await post();

    expect(response.status).toBe(401);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("maps rate limiting to 429", async () => {
    mocks.verifyMfaChallenge.mockRejectedValue(
      new RateLimitExceededError(10, 60),
    );

    const response = await post();

    expect(response.status).toBe(429);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects malformed stored OAuth context", async () => {
    mocks.verifyMfaChallenge.mockResolvedValue({
      ...verified,
      context: {
        ...validContext,
        unexpected: "untrusted",
      },
    });

    const response = await post();

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects challenge and context environment mismatches", async () => {
    mocks.verifyMfaChallenge.mockResolvedValue({
      ...verified,
      environmentId: "another_environment",
    });

    const response = await post();

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("does not create a session if the OAuth request is no longer valid", async () => {
    mocks.validateHostedOAuthRequest.mockRejectedValue(
      new Error("Redirect URI is no longer allowed."),
    );

    const response = await post();

    expect(response.status).toBe(400);
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("returns a generic error if session creation fails", async () => {
    mocks.createSession.mockRejectedValue(
      new Error("Sensitive database failure."),
    );

    const response = await post();

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Unable to complete verification.",
    });
  });

  it("rejects oversized bodies even when Content-Length is absent", async () => {
    const response = await POST(
      makeRequest(JSON.stringify({ code: "1".repeat(5000) })),
    );

    expect(response.status).toBe(413);
    expect(mocks.verifyMfaChallenge).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });});
