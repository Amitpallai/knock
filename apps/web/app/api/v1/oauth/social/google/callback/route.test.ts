import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  consumeSocialOAuthTransaction: vi.fn(),
  completeSocialAccountLinkCallback: vi.fn().mockResolvedValue(null),
  exchangeGoogleAuthorizationCode: vi.fn(),
  getSocialOAuthCallbackUrl: vi.fn(),
  signInWithSocialIdentity: vi.fn(),
  createOAuthAuthorizeUrl: vi.fn(),
}));

vi.mock("@/lib/social-account-link-callback", () => ({
  completeSocialAccountLinkCallback: mocks.completeSocialAccountLinkCallback,
}));

vi.mock("@knock/auth-server", () => {
  class SocialIdentityError extends Error {
    constructor(
      public readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = "SocialIdentityError";
    }
  }

  class RateLimitExceededError extends Error {
    constructor(limit: number, retryAfterSeconds: number) {
      super("Rate limited.");
      this.name = "RateLimitExceededError";
    }
  }

  class OrganizationSsoError extends Error {
    constructor(
      message: string,
      public readonly code: string,
    ) {
      super(message);
      this.name = "OrganizationSsoError";
    }
  }

  return {
    SocialIdentityError,
    RateLimitExceededError,
    OrganizationSsoError,
    signInWithSocialIdentity: mocks.signInWithSocialIdentity,
  };
});

vi.mock("@/lib/social-oauth-transactions", () => ({
  consumeSocialOAuthTransaction: mocks.consumeSocialOAuthTransaction,
}));

vi.mock("@/lib/social-oauth-providers", () => ({
  exchangeGoogleAuthorizationCode: mocks.exchangeGoogleAuthorizationCode,
  getSocialOAuthCallbackUrl: mocks.getSocialOAuthCallbackUrl,
}));

vi.mock("@/lib/hosted-oauth", () => ({
  createOAuthAuthorizeUrl: mocks.createOAuthAuthorizeUrl,
}));

import { GET } from "./route";
import {
  RateLimitExceededError,
  SocialIdentityError,
} from "@knock/auth-server";

const BASE_URL = "http://localhost:3000";
const CALLBACK_URL =
  "http://localhost:3000/api/v1/oauth/social/google/callback";
const STATE = "A".repeat(43);
const ENVIRONMENT_ID = "env_google_test";
const USER_ID = "user_google_test";
const REDIRECT_URI = "http://localhost:4000/api/auth/callback";

const context = {
  environmentId: ENVIRONMENT_ID,
  environmentName: "Development",
  applicationName: "Google Test App",
  redirectUri: REDIRECT_URI,
  state: "oauth_client_state",
  codeChallenge: "B".repeat(43),
  scopes: ["profile:read", "email:read"],
};

const transaction = {
  provider: "google",
  context,
  codeVerifier: "C".repeat(43),
  nonce: "D".repeat(43),
};

const profile = {
  providerUserId: "google-user-123",
  email: "person@example.com",
  emailVerified: true as const,
  firstName: "Test",
  lastName: "Person",
  imageUrl: "https://example.com/avatar.png",
};

const sessionResult = {
  mfaRequired: false,
  session: {
    token: "google_session_token",
    session: {
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
    },
  },
};

function makeRequest(query = "state=" + STATE) {
  return new NextRequest(`${CALLBACK_URL}?${query}`, { method: "GET" });
}

function location(response: Response) {
  return response.headers.get("location") ?? "";
}

describe("GET /api/v1/oauth/social/google/callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.NEXT_PUBLIC_APP_URL = BASE_URL;

    mocks.consumeSocialOAuthTransaction.mockResolvedValue(transaction);
    mocks.getSocialOAuthCallbackUrl.mockReturnValue(CALLBACK_URL);
    mocks.exchangeGoogleAuthorizationCode.mockResolvedValue(profile);
    mocks.signInWithSocialIdentity.mockResolvedValue(sessionResult);
    mocks.createOAuthAuthorizeUrl.mockReturnValue(
      `${BASE_URL}/oauth/authorize?state=oauth_client_state`,
    );
  });

  it("rejects a missing state without consuming a transaction", async () => {
    const response = await GET(makeRequest("code=google-code"));

    expect(response.status).toBe(303);
    expect(location(response)).toContain("invalid_social_state");
    expect(mocks.consumeSocialOAuthTransaction).not.toHaveBeenCalled();
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects an oversized state", async () => {
    const response = await GET(makeRequest(`state=${"A".repeat(129)}`));

    expect(response.status).toBe(303);
    expect(location(response)).toContain("invalid_social_state");
    expect(mocks.consumeSocialOAuthTransaction).not.toHaveBeenCalled();
  });

  it("rejects missing, expired, or replayed transactions", async () => {
    mocks.consumeSocialOAuthTransaction.mockResolvedValue(null);

    const response = await GET(makeRequest());

    expect(response.status).toBe(303);
    expect(location(response)).toContain("invalid_or_expired_social_state");
    expect(mocks.consumeSocialOAuthTransaction).toHaveBeenCalledWith({
      state: STATE,
      expectedProvider: "google",
    });
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.signInWithSocialIdentity).not.toHaveBeenCalled();
  });

  it("handles transaction-store failures without exchanging a code", async () => {
    mocks.consumeSocialOAuthTransaction.mockRejectedValue(
      new Error("Redis connection details"),
    );

    const response = await GET(makeRequest());

    expect(response.status).toBe(303);
    expect(location(response)).toContain("social_sign_in_unavailable");
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
  });

  it("handles provider access denial after consuming state", async () => {
    const response = await GET(
      makeRequest(`state=${STATE}&error=access_denied`),
    );

    expect(response.status).toBe(303);
    expect(location(response)).toContain("google_access_denied");
    expect(mocks.consumeSocialOAuthTransaction).toHaveBeenCalled();
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.signInWithSocialIdentity).not.toHaveBeenCalled();
  });

  it("rejects a missing authorization code", async () => {
    const response = await GET(makeRequest());

    expect(response.status).toBe(303);
    expect(location(response)).toContain("invalid_google_response");
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
  });

  it("exchanges the code and creates a session for a valid Google identity", async () => {
    const response = await GET(
      makeRequest(`state=${STATE}&code=google-authorization-code`),
    );

    expect(response.status).toBe(303);
    expect(location(response)).toBe(
      `${BASE_URL}/oauth/authorize?state=oauth_client_state`,
    );

    expect(mocks.exchangeGoogleAuthorizationCode).toHaveBeenCalledWith({
      code: "google-authorization-code",
      codeVerifier: transaction.codeVerifier,
      nonce: transaction.nonce,
      redirectUri: CALLBACK_URL,
    });

    expect(mocks.signInWithSocialIdentity).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENVIRONMENT_ID,
        provider: "google",
        providerUserId: profile.providerUserId,
        email: profile.email,
        emailVerified: true,
        firstName: profile.firstName,
        lastName: profile.lastName,
        imageUrl: profile.imageUrl,
        mfaContext: context,
      }),
    );

    const cookie = response.cookies.get("knock_session");
    expect(cookie?.value).toBe("google_session_token");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("requires MFA before creating a session", async () => {
    mocks.signInWithSocialIdentity.mockResolvedValue({
      mfaRequired: true,
      challengeToken: "social_mfa_challenge_token",
      expiresIn: 300,
    });

    const response = await GET(
      makeRequest(`state=${STATE}&code=google-authorization-code`),
    );

    expect(response.status).toBe(303);
    expect(location(response)).toContain("social_mfa=1");
    expect(location(response)).toContain("social_mfa_required");

    const cookie = response.cookies.get("knock_social_mfa");
    expect(cookie?.value).toBe("social_mfa_challenge_token");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.maxAge).toBe(300);

    expect(response.cookies.get("knock_session")).toBeUndefined();
    expect(response.cookies.get("__Host-knock_session")).toBeUndefined();
  });

  it("maps existing email accounts to explicit account linking", async () => {
    mocks.signInWithSocialIdentity.mockRejectedValue(
      new SocialIdentityError(
        "ACCOUNT_LINK_REQUIRED",
        "An account already exists.",
      ),
    );

    const response = await GET(
      makeRequest(`state=${STATE}&code=google-authorization-code`),
    );

    expect(response.status).toBe(303);
    expect(location(response)).toContain("account_link_required");
    expect(response.cookies.get("knock_session")).toBeUndefined();
  });

  it("maps disabled accounts to a safe error", async () => {
    mocks.signInWithSocialIdentity.mockRejectedValue(
      new SocialIdentityError("USER_DISABLED", "Account disabled."),
    );

    const response = await GET(
      makeRequest(`state=${STATE}&code=google-authorization-code`),
    );

    expect(location(response)).toContain("account_unavailable");
    expect(response.cookies.get("knock_session")).toBeUndefined();
  });

  it("maps identity conflicts to a safe error", async () => {
    mocks.signInWithSocialIdentity.mockRejectedValue(
      new SocialIdentityError("IDENTITY_CONFLICT", "Identity conflict."),
    );

    const response = await GET(
      makeRequest(`state=${STATE}&code=google-authorization-code`),
    );

    expect(location(response)).toContain("identity_conflict");
    expect(response.cookies.get("knock_session")).toBeUndefined();
  });

  it("maps rate limits without exposing internal details", async () => {
    mocks.signInWithSocialIdentity.mockRejectedValue(
      new RateLimitExceededError(10, 60),
    );

    const response = await GET(
      makeRequest(`state=${STATE}&code=google-authorization-code`),
    );

    expect(location(response)).toContain("social_rate_limited");
    expect(response.cookies.get("knock_session")).toBeUndefined();
  });

  it("does not create a session when Google code exchange fails", async () => {
    mocks.exchangeGoogleAuthorizationCode.mockRejectedValue(
      new Error("Sensitive token endpoint response"),
    );

    const response = await GET(
      makeRequest(`state=${STATE}&code=google-authorization-code`),
    );

    expect(location(response)).toContain("social_sign_in_failed");
    expect(mocks.signInWithSocialIdentity).not.toHaveBeenCalled();
    expect(response.cookies.get("knock_session")).toBeUndefined();
  });
});
