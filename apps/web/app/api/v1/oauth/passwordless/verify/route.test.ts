import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  verifyPasswordlessSignIn: vi.fn(),
  createSession: vi.fn(),
  validateHostedOAuthRequest: vi.fn(),
  restoreHostedOAuthContext: vi.fn(),
  createOAuthAuthenticationResponse: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  verifyPasswordlessSignIn: mocks.verifyPasswordlessSignIn,
  createSession: mocks.createSession,
  PasswordlessError: class PasswordlessError extends Error {},
  RateLimitExceededError: class RateLimitExceededError extends Error {},
  OrganizationSsoError: class OrganizationSsoError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

vi.mock("@/lib/hosted-oauth", () => ({
  HostedOAuthRequestError: class HostedOAuthRequestError extends Error {},
  validateHostedOAuthRequest: mocks.validateHostedOAuthRequest,
  restoreHostedOAuthContext: mocks.restoreHostedOAuthContext,
  createOAuthAuthenticationResponse: mocks.createOAuthAuthenticationResponse,
}));

import { POST } from "./route";

const ORIGIN = "http://localhost:3000";
const TOKEN = "T".repeat(43);

const CONTEXT = {
  environmentId: "env_test_123",
  environmentName: "Development",
  applicationName: "Test Application",
  redirectUri: "http://localhost:4000/callback",
  state: "client-state",
  codeChallenge: "A".repeat(43),
  scopes: ["profile:read", "email:read"],
  signInMethods: ["password", "email_otp", "magic_link", "google", "github"],
};

const STORED_CONTEXT = { transactionId: "transaction_test_123" };

const VALID_OTP_BODY = {
  method: "email_otp",
  email: "user@example.com",
  token: "123456",
  response_type: "code",
  client_id: "client_test_123",
  redirect_uri: "http://localhost:4000/callback",
  state: "client-state",
  code_challenge: "A".repeat(43),
  code_challenge_method: "S256",
  scope: "profile:read email:read",
};

function makeRequest(body: unknown, origin = ORIGIN) {
  return new NextRequest(`${ORIGIN}/api/v1/oauth/passwordless/verify`, {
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

function makeVerificationResult(mfaRequired = false) {
  return {
    environmentId: CONTEXT.environmentId,
    userId: "user_test_123",
    context: STORED_CONTEXT,
    mfaRequired,
  };
}

describe("POST /api/v1/oauth/passwordless/verify", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.validateHostedOAuthRequest.mockResolvedValue(CONTEXT);
    mocks.restoreHostedOAuthContext.mockResolvedValue(CONTEXT);
    mocks.verifyPasswordlessSignIn.mockResolvedValue(
      makeVerificationResult(),
    );
    mocks.createSession.mockResolvedValue({
      token: "test-session-token",
      session: {
        expiresAt: new Date("2027-01-01T00:00:00.000Z"),
      },
    });
    mocks.createOAuthAuthenticationResponse.mockReturnValue(
      Response.json({ redirectTo: "http://localhost:4000/callback?code=test" }),
    );
  });

  it.each([
    ["magic_link", { method: "magic_link", token: TOKEN }],
    ["email_otp", VALID_OTP_BODY],
  ] as const)(
    "rejects a previously issued %s token when the method is now disabled",
    async (_method, body) => {
      mocks.restoreHostedOAuthContext.mockResolvedValue({
        ...CONTEXT,
        signInMethods: ["password", "google"],
      });

      const response = await POST(makeRequest(body));

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        code: "SIGN_IN_METHOD_DISABLED",
        error: "This sign-in method is not enabled for this application.",
      });

      expect(mocks.verifyPasswordlessSignIn).toHaveBeenCalledOnce();
      expect(mocks.restoreHostedOAuthContext).toHaveBeenCalledWith(
        STORED_CONTEXT,
      );
      expect(mocks.createSession).not.toHaveBeenCalled();
      expect(mocks.createOAuthAuthenticationResponse).not.toHaveBeenCalled();
    },
  );

  it("creates a session after successful OTP verification when enabled", async () => {
    const response = await POST(makeRequest(VALID_OTP_BODY));

    expect(response.status).toBe(200);
    expect(mocks.validateHostedOAuthRequest).toHaveBeenCalledOnce();

    expect(mocks.verifyPasswordlessSignIn).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "email_otp",
        email: "user@example.com",
        token: "123456",
        environmentId: CONTEXT.environmentId,
        ipAddress: "192.0.2.10",
        userAgent: "Knock test",
      }),
    );

    expect(mocks.createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: CONTEXT.environmentId,
        userId: "user_test_123",
        ipAddress: "192.0.2.10",
        userAgent: "Knock test",
      }),
    );

    expect(mocks.createOAuthAuthenticationResponse).toHaveBeenCalledWith(
      CONTEXT,
      expect.objectContaining({
        mfaRequired: false,
        session: expect.any(Object),
      }),
    );
  });

  it("does not create an MFA response when the method has been disabled", async () => {
    mocks.verifyPasswordlessSignIn.mockResolvedValue(
      makeVerificationResult(true),
    );
    mocks.restoreHostedOAuthContext.mockResolvedValue({
      ...CONTEXT,
      signInMethods: ["password"],
    });

    const response = await POST(
      makeRequest({ method: "magic_link", token: TOKEN }),
    );

    expect(response.status).toBe(403);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.createOAuthAuthenticationResponse).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests before verifying the token", async () => {
    const response = await POST(
      makeRequest(
        { method: "magic_link", token: TOKEN },
        "http://attacker.example",
      ),
    );

    expect(response.status).toBe(403);
    expect(mocks.verifyPasswordlessSignIn).not.toHaveBeenCalled();
    expect(mocks.restoreHostedOAuthContext).not.toHaveBeenCalled();
  });
});
