import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  linkSocialAccountAfterReauthentication: vi.fn(),
  authenticateCustomerSession: vi.fn(),
  consumeSocialAccountLinkTransaction: vi.fn(),
  exchangeGoogleAuthorizationCode: vi.fn(),
  getSocialOAuthCallbackUrl: vi.fn(),
  exchangeGitHubAuthorizationCode: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class SocialAccountLinkingError extends Error {
    constructor(
      public readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = "SocialAccountLinkingError";
    }
  }

  class RateLimitExceededError extends Error {
    constructor(
      public readonly limit: number,
      public readonly retryAfterSeconds: number,
    ) {
      super("Too many requests.");
      this.name = "RateLimitExceededError";
    }
  }

  return {
    SocialAccountLinkingError,
    RateLimitExceededError,
    linkSocialAccountAfterReauthentication:
      mocks.linkSocialAccountAfterReauthentication,
  };
});

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@/lib/social-account-link-transactions", () => ({
  consumeSocialAccountLinkTransaction:
    mocks.consumeSocialAccountLinkTransaction,
}));

vi.mock("@/lib/social-oauth-providers", () => ({
  exchangeGoogleAuthorizationCode: mocks.exchangeGoogleAuthorizationCode,
  getSocialOAuthCallbackUrl: mocks.getSocialOAuthCallbackUrl,
}));

vi.mock("@/lib/github-social-oauth", () => ({
  exchangeGitHubAuthorizationCode: mocks.exchangeGitHubAuthorizationCode,
}));

import { completeSocialAccountLinkCallback } from "@/lib/social-account-link-callback";
import {
  RateLimitExceededError,
  SocialAccountLinkingError,
} from "@knock/auth-server";

const environmentId = "env_test_123";
const userId = "user_test_123";
const sessionId = "session_test_123";
const state = "A".repeat(43);

const transaction = {
  provider: "google" as const,
  environmentId,
  userId,
  sessionId,
  codeVerifier: "B".repeat(43),
  nonce: "C".repeat(43),
};

const googleProfile = {
  providerUserId: "google-sub-123",
  email: "user@example.com",
  emailVerified: true as const,
};

const githubProfile = {
  providerUserId: "github-123",
  email: "user@example.com",
  emailVerified: true as const,
};

function makeRequest(query = "state=" + state + "&code=oauth-code") {
  return new NextRequest(
    `https://knock.test/api/v1/oauth/social/google/callback?${query}`,
  );
}

function locationOf(response: NextResponse) {
  return response.headers.get("location") ?? "";
}

describe("completeSocialAccountLinkCallback", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    process.env.NEXT_PUBLIC_APP_URL = "https://knock.test";

    mocks.consumeSocialAccountLinkTransaction.mockResolvedValue(transaction);

    mocks.authenticateCustomerSession.mockResolvedValue({
      environmentId,
      session: {
        id: sessionId,
        userId,
      },
    });

    mocks.getSocialOAuthCallbackUrl.mockImplementation(
      (provider: string) =>
        `https://knock.test/api/v1/oauth/social/${provider}/callback`,
    );

    mocks.exchangeGoogleAuthorizationCode.mockResolvedValue(googleProfile);
    mocks.exchangeGitHubAuthorizationCode.mockResolvedValue(githubProfile);
    mocks.linkSocialAccountAfterReauthentication.mockResolvedValue({
      provider: "google",
      providerEmail: "user@example.com",
    });
  });

  it("completes Google linking and preserves the current session", async () => {
    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(response).not.toBeNull();
    expect(response?.status).toBe(303);
    expect(locationOf(response!)).toContain("/oauth/account");
    expect(locationOf(response!)).toContain("social_link=linked");
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(response?.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response?.headers.get("set-cookie")).toBeNull();

    expect(mocks.consumeSocialAccountLinkTransaction).toHaveBeenCalledWith({
      state,
      expectedProvider: "google",
    });

    expect(mocks.exchangeGoogleAuthorizationCode).toHaveBeenCalledWith({
      code: "oauth-code",
      codeVerifier: transaction.codeVerifier,
      nonce: transaction.nonce,
      redirectUri:
        "https://knock.test/api/v1/oauth/social/google/callback",
    });

    expect(mocks.linkSocialAccountAfterReauthentication).toHaveBeenCalledWith({
      environmentId,
      userId,
      provider: "google",
      providerUserId: googleProfile.providerUserId,
      email: googleProfile.email,
      emailVerified: true,
    });

    expect(mocks.exchangeGitHubAuthorizationCode).not.toHaveBeenCalled();
  });

  it("completes GitHub linking with the GitHub code exchange", async () => {
    const githubTransaction = {
      ...transaction,
      provider: "github" as const,
    };

    mocks.consumeSocialAccountLinkTransaction.mockResolvedValue(
      githubTransaction,
    );

    const request = new NextRequest(
      `https://knock.test/api/v1/oauth/social/github/callback?state=${state}&code=github-code`,
    );

    const response = await completeSocialAccountLinkCallback(
      request,
      state,
      "github",
    );

    expect(response?.status).toBe(303);
    expect(locationOf(response!)).toContain("social_link=linked");

    expect(mocks.exchangeGitHubAuthorizationCode).toHaveBeenCalledWith({
      code: "github-code",
      codeVerifier: transaction.codeVerifier,
      redirectUri:
        "https://knock.test/api/v1/oauth/social/github/callback",
    });

    expect(mocks.linkSocialAccountAfterReauthentication).toHaveBeenCalledWith({
      environmentId,
      userId,
      provider: "github",
      providerUserId: githubProfile.providerUserId,
      email: githubProfile.email,
      emailVerified: true,
    });

    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
  });

  it("returns null when no account-link transaction exists", async () => {
    mocks.consumeSocialAccountLinkTransaction.mockResolvedValue(null);

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(response).toBeNull();
    expect(mocks.authenticateCustomerSession).not.toHaveBeenCalled();
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.linkSocialAccountAfterReauthentication).not.toHaveBeenCalled();
  });

  it("fails closed when the account-link transaction store is unavailable", async () => {
    mocks.consumeSocialAccountLinkTransaction.mockRejectedValue(
      new Error("Redis unavailable"),
    );

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(response?.status).toBe(303);
    expect(locationOf(response!)).toContain("social_link=link_unavailable");
    expect(mocks.authenticateCustomerSession).not.toHaveBeenCalled();
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
  });

  it("requires the original authenticated session", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 }),
    });

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=session_required");
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.linkSocialAccountAfterReauthentication).not.toHaveBeenCalled();
  });

  it("rejects a different user, environment, or session", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      environmentId: "another-environment",
      session: {
        id: "another-session",
        userId: "another-user",
      },
    });

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=session_required");
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.linkSocialAccountAfterReauthentication).not.toHaveBeenCalled();
  });

  it("handles provider cancellation without exchanging a code", async () => {
    const response = await completeSocialAccountLinkCallback(
      makeRequest("state=" + state + "&error=access_denied"),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=link_cancelled");
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
    expect(mocks.linkSocialAccountAfterReauthentication).not.toHaveBeenCalled();
  });

  it("rejects a missing authorization code", async () => {
    const response = await completeSocialAccountLinkCallback(
      makeRequest("state=" + state),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=link_failed");
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects an oversized authorization code", async () => {
    const response = await completeSocialAccountLinkCallback(
      makeRequest("state=" + state + "&code=" + "x".repeat(4097)),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=link_failed");
    expect(mocks.exchangeGoogleAuthorizationCode).not.toHaveBeenCalled();
  });

  it("maps an already-linked identity to a safe result", async () => {
    mocks.linkSocialAccountAfterReauthentication.mockRejectedValue(
      new SocialAccountLinkingError(
        "IDENTITY_ALREADY_LINKED",
        "Already linked",
      ),
    );

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=already_linked");
  });

  it("maps an identity conflict to a safe result", async () => {
    mocks.linkSocialAccountAfterReauthentication.mockRejectedValue(
      new SocialAccountLinkingError("IDENTITY_CONFLICT", "Conflict"),
    );

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=identity_conflict");
  });

  it("maps a deleted or unavailable account safely", async () => {
    mocks.linkSocialAccountAfterReauthentication.mockRejectedValue(
      new SocialAccountLinkingError("USER_NOT_FOUND", "Missing account"),
    );

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=account_unavailable");
  });

  it("maps rate limiting to a safe result", async () => {
    mocks.linkSocialAccountAfterReauthentication.mockRejectedValue(
      new RateLimitExceededError(5, 60),
    );

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=rate_limited");
  });

  it("does not link when provider code exchange fails", async () => {
    mocks.exchangeGoogleAuthorizationCode.mockRejectedValue(
      new Error("Provider token exchange failed"),
    );

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=link_failed");
    expect(mocks.linkSocialAccountAfterReauthentication).not.toHaveBeenCalled();
  });

  it("maps unexpected linking errors without exposing internal details", async () => {
    mocks.linkSocialAccountAfterReauthentication.mockRejectedValue(
      new Error("Sensitive database detail"),
    );

    const response = await completeSocialAccountLinkCallback(
      makeRequest(),
      state,
      "google",
    );

    expect(locationOf(response!)).toContain("social_link=link_failed");
    expect(locationOf(response!)).not.toContain("Sensitive");
  });
});