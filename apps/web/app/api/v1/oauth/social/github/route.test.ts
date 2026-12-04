import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  validateHostedOAuthRequest: vi.fn(),
  createSocialOAuthTransaction: vi.fn(),
  getSocialOAuthCallbackUrl: vi.fn(),
  buildGitHubAuthorizationUrl: vi.fn(),
}));

vi.mock("@/lib/hosted-oauth", () => {
  class HostedOAuthRequestError extends Error {}
  return {
    HostedOAuthRequestError,
    validateHostedOAuthRequest: mocks.validateHostedOAuthRequest,
  };
});

vi.mock("@/lib/social-oauth-transactions", () => ({
  createSocialOAuthTransaction: mocks.createSocialOAuthTransaction,
}));

vi.mock("@/lib/github-social-oauth", () => ({
  buildGitHubAuthorizationUrl: mocks.buildGitHubAuthorizationUrl,
}));

vi.mock("@/lib/social-oauth-providers", () => ({
  getSocialOAuthCallbackUrl: mocks.getSocialOAuthCallbackUrl,
}));

import { GET } from "./route";
import { HostedOAuthRequestError } from "@/lib/hosted-oauth";

const BASE_URL = "http://localhost:3000";
const CONTEXT = {
  environmentId: "env_test",
  environmentName: "Development",
  applicationName: "Test App",
  redirectUri: "http://localhost:4000/callback",
  state: "client-state",
  codeChallenge: "B".repeat(43),
  scopes: ["profile:read"],
};

function makeRequest(query = "") {
  return new NextRequest(
    `${BASE_URL}/api/v1/oauth/social/github${query ? `?${query}` : ""}`,
  );
}

function validQuery() {
  return new URLSearchParams({
    response_type: "code",
    client_id: "client_test",
    redirect_uri: "http://localhost:4000/callback",
    state: "client-state",
    code_challenge: "B".repeat(43),
    code_challenge_method: "S256",
    scope: "profile:read",
  });
}

describe("GET /api/v1/oauth/social/github", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.validateHostedOAuthRequest.mockResolvedValue(CONTEXT);
    mocks.createSocialOAuthTransaction.mockResolvedValue({
      state: "A".repeat(43),
      authorizationUrlParameters: {
        codeChallenge: "D".repeat(43),
      },
    });
    mocks.getSocialOAuthCallbackUrl.mockReturnValue(
      `${BASE_URL}/api/v1/oauth/social/github/callback`,
    );
    mocks.buildGitHubAuthorizationUrl.mockReturnValue(
      "https://github.com/login/oauth/authorize?state=opaque",
    );
  });

  it("rejects missing OAuth parameters", async () => {
    const response = await GET(makeRequest());

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
    expect(mocks.createSocialOAuthTransaction).not.toHaveBeenCalled();
  });

  it("rejects unsupported response types and PKCE methods", async () => {
    const query = validQuery();
    query.set("response_type", "token");

    const response = await GET(makeRequest(query.toString()));

    expect(response.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();

    const invalidMethod = validQuery();
    invalidMethod.set("code_challenge_method", "plain");

    const secondResponse = await GET(makeRequest(invalidMethod.toString()));

    expect(secondResponse.status).toBe(400);
    expect(mocks.validateHostedOAuthRequest).not.toHaveBeenCalled();
  });

  it("validates the hosted request and redirects to GitHub", async () => {
    const query = validQuery();
    const response = await GET(makeRequest(query.toString()));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://github.com/login/oauth/authorize?state=opaque",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");

    expect(mocks.validateHostedOAuthRequest).toHaveBeenCalledWith({
      responseType: "code",
      clientId: "client_test",
      redirectUri: "http://localhost:4000/callback",
      state: "client-state",
      codeChallenge: "B".repeat(43),
      codeChallengeMethod: "S256",
      scope: "profile:read",
    });

    expect(mocks.createSocialOAuthTransaction).toHaveBeenCalledWith({
      provider: "github",
      context: CONTEXT,
    });

    expect(mocks.buildGitHubAuthorizationUrl).toHaveBeenCalledWith({
      state: "A".repeat(43),
      codeChallenge: "D".repeat(43),
      redirectUri: `${BASE_URL}/api/v1/oauth/social/github/callback`,
    });
  });

  it("rejects a hosted OAuth request validation error", async () => {
    mocks.validateHostedOAuthRequest.mockRejectedValue(
      new HostedOAuthRequestError("Invalid client."),
    );

    const response = await GET(makeRequest(validQuery().toString()));

    expect(response.status).toBe(400);
    expect(mocks.createSocialOAuthTransaction).not.toHaveBeenCalled();
  });

  it("returns a safe unavailable response when transaction storage fails", async () => {
    mocks.createSocialOAuthTransaction.mockRejectedValue(
      new Error("Redis internals"),
    );

    const response = await GET(makeRequest(validQuery().toString()));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "GitHub sign-in is temporarily unavailable.",
    });
  });

  it("does not build an authorization URL when callback configuration fails", async () => {
    mocks.getSocialOAuthCallbackUrl.mockImplementation(() => {
      throw new Error("Invalid callback configuration");
    });

    const response = await GET(makeRequest(validQuery().toString()));

    expect(response.status).toBe(503);
    expect(mocks.buildGitHubAuthorizationUrl).not.toHaveBeenCalled();
  });
});
