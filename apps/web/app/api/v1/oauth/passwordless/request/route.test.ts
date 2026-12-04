import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requestPasswordlessSignIn: vi.fn(),
  sendEmailOtp: vi.fn(),
  sendMagicLinkEmail: vi.fn(),
  validateHostedOAuthRequest: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  requestPasswordlessSignIn: mocks.requestPasswordlessSignIn,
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

vi.mock("@/lib/account-security-email", () => ({
  sendEmailOtp: mocks.sendEmailOtp,
  sendMagicLinkEmail: mocks.sendMagicLinkEmail,
}));

vi.mock("@/lib/hosted-oauth", () => ({
  HostedOAuthRequestError: class HostedOAuthRequestError extends Error {},
  validateHostedOAuthRequest: mocks.validateHostedOAuthRequest,
}));

import { POST } from "./route";

const ORIGIN = "http://localhost:3000";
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

const VALID_BODY = {
  email: "user@example.com",
  method: "email_otp",
  response_type: "code",
  client_id: "client_test_123",
  redirect_uri: "http://localhost:4000/callback",
  state: "client-state",
  code_challenge: "A".repeat(43),
  code_challenge_method: "S256",
  scope: "profile:read email:read",
};

function makeRequest(body: unknown = VALID_BODY, origin = ORIGIN) {
  return new NextRequest(`${ORIGIN}/api/v1/oauth/passwordless/request`, {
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

describe("POST /api/v1/oauth/passwordless/request", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.validateHostedOAuthRequest.mockResolvedValue(CONTEXT);
    mocks.requestPasswordlessSignIn.mockResolvedValue({
      email: "user@example.com",
      token: "123456",
    });
    mocks.sendEmailOtp.mockResolvedValue(undefined);
    mocks.sendMagicLinkEmail.mockResolvedValue(undefined);
  });

  it.each(["email_otp", "magic_link"] as const)(
    "rejects %s when the method is disabled",
    async (method) => {
      mocks.validateHostedOAuthRequest.mockResolvedValue({
        ...CONTEXT,
        signInMethods: ["password", "google"],
      });

      const response = await POST(
        makeRequest({ ...VALID_BODY, method }),
      );

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        code: "SIGN_IN_METHOD_DISABLED",
        error: "This sign-in method is not enabled for this application.",
      });

      expect(mocks.requestPasswordlessSignIn).not.toHaveBeenCalled();
      expect(mocks.sendEmailOtp).not.toHaveBeenCalled();
      expect(mocks.sendMagicLinkEmail).not.toHaveBeenCalled();
    },
  );

  it("requests an email OTP and sends the OTP email when enabled", async () => {
    const response = await POST(makeRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      message:
        "If an account exists for that email, sign-in instructions will be sent.",
    });

    expect(mocks.requestPasswordlessSignIn).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: CONTEXT.environmentId,
        email: "user@example.com",
        method: "email_otp",
        context: CONTEXT,
        ipAddress: "192.0.2.10",
      }),
    );

    expect(mocks.sendEmailOtp).toHaveBeenCalledWith({
      to: "user@example.com",
      code: "123456",
    });
    expect(mocks.sendMagicLinkEmail).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("requests a magic link and sends the magic-link email when enabled", async () => {
    mocks.requestPasswordlessSignIn.mockResolvedValue({
      email: "user@example.com",
      token: "M".repeat(43),
    });

    const response = await POST(
      makeRequest({ ...VALID_BODY, method: "magic_link" }),
    );

    expect(response.status).toBe(200);
    expect(mocks.requestPasswordlessSignIn).toHaveBeenCalledWith(
      expect.objectContaining({ method: "magic_link" }),
    );
    expect(mocks.sendMagicLinkEmail).toHaveBeenCalledWith({
      to: "user@example.com",
      token: "M".repeat(43),
    });
    expect(mocks.sendEmailOtp).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests before validating OAuth", async () => {
    const response = await POST(
      makeRequest(VALID_BODY, "http://attacker.example"),
    );

    expect(response.status).toBe(403);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.requestPasswordlessSignIn).not.toHaveBeenCalled();
  });
});
