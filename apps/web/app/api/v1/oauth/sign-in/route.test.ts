import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  getSecurityPolicy: vi.fn(),
  sendLoginNotificationEmail: vi.fn(),
  validateHostedOAuthRequest: vi.fn(),
  createOAuthAuthorizeUrl: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  signIn: mocks.signIn,
  getSecurityPolicy: mocks.getSecurityPolicy,
  RateLimitExceededError: class RateLimitExceededError extends Error {
    retryAfterSeconds: number;
    constructor(retryAfterSeconds: number) {
      super("Rate limited");
      this.retryAfterSeconds = retryAfterSeconds;
    }
  },
  OrganizationSsoError: class OrganizationSsoError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

vi.mock("@/lib/account-security-email", () => ({
  sendLoginNotificationEmail: mocks.sendLoginNotificationEmail,
}));

vi.mock("@/lib/hosted-oauth", () => ({
  HostedOAuthRequestError: class HostedOAuthRequestError extends Error {},
  validateHostedOAuthRequest: mocks.validateHostedOAuthRequest,
  createOAuthAuthorizeUrl: mocks.createOAuthAuthorizeUrl,
}));

import { POST } from "./route";

const ORIGIN = "http://localhost:3000";
const ENVIRONMENT_ID = "env_test_123";

const CONTEXT = {
  environmentId: ENVIRONMENT_ID,
  environmentName: "Development",
  applicationName: "Test Application",
  redirectUri: "http://localhost:4000/callback",
  state: "client-state",
  codeChallenge: "A".repeat(43),
  scopes: ["profile:read", "email:read"],
  signInMethods: ["password", "email_otp", "magic_link", "google", "github"],
};

const VALID_BODY = {
  identifier: "user@example.com",
  password: "StrongPassword123!",
  response_type: "code",
  client_id: "client_test_123",
  redirect_uri: "http://localhost:4000/callback",
  state: "client-state",
  code_challenge: "A".repeat(43),
  code_challenge_method: "S256",
  scope: "profile:read email:read",
};

function makeRequest(
  body: unknown = VALID_BODY,
  origin = ORIGIN,
) {
  return new NextRequest(`${ORIGIN}/api/v1/oauth/sign-in`, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      "user-agent": "Knock test",
      "x-forwarded-for": "192.0.2.10",
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/v1/oauth/sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.validateHostedOAuthRequest.mockResolvedValue(CONTEXT);
    mocks.createOAuthAuthorizeUrl.mockReturnValue(
      "http://localhost:4000/callback?code=authorization-code",
    );
    mocks.getSecurityPolicy.mockResolvedValue({
      loginNotificationsEnabled: false,
    });
    mocks.sendLoginNotificationEmail.mockResolvedValue(undefined);

    mocks.signIn.mockResolvedValue({
      mfaRequired: false,
      user: {
        id: "user_123",
        email: "user@example.com",
      },
      session: {
        token: "test-session-token",
        session: {
          expiresAt: new Date("2027-01-01T00:00:00.000Z"),
        },
      },
    });
  });

  it("rejects password sign-in when password is disabled", async () => {
    mocks.validateHostedOAuthRequest.mockResolvedValue({
      ...CONTEXT,
      signInMethods: ["email_otp", "magic_link", "google"],
    });

    const response = await POST(makeRequest());

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "SIGN_IN_METHOD_DISABLED",
      error: "Password sign-in is not enabled for this application.",
    });

    expect(mocks.validateHostedOAuthRequest).toHaveBeenCalledOnce();
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.createOAuthAuthorizeUrl).not.toHaveBeenCalled();
  });

  it("signs in with password when password is enabled", async () => {
    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      redirectTo:
        "http://localhost:4000/callback?code=authorization-code",
    });

    expect(mocks.signIn).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENVIRONMENT_ID,
        identifier: "user@example.com",
        password: "StrongPassword123!",
        userAgent: "Knock test",
        ipAddress: "192.0.2.10",
        mfaContext: CONTEXT,
      }),
    );

    expect(mocks.createOAuthAuthorizeUrl).toHaveBeenCalledWith(CONTEXT);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toContain(
      "knock_session=test-session-token",
    );
  });

  it("rejects cross-origin requests before validating OAuth", async () => {
    const response = await POST(
      makeRequest(VALID_BODY, "http://attacker.example"),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Cross-origin sign-in requests are not allowed.",
    });

    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.signIn).not.toHaveBeenCalled();
  });
});
