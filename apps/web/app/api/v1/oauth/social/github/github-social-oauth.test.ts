import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildGitHubAuthorizationUrl,
  exchangeGitHubAuthorizationCode,
} from "@/lib/github-social-oauth";

const state = "A".repeat(43);
const verifier = "B".repeat(43);
const challenge = "C".repeat(43);
const callback = "http://localhost:3000/api/v1/oauth/social/github/callback";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function successfulFetchMock() {
  return vi.fn()
    .mockResolvedValueOnce(jsonResponse({
      access_token: "test-access-token",
      token_type: "bearer",
    }))
    .mockResolvedValueOnce(jsonResponse({
      id: 123456,
      name: "Ada Lovelace",
      avatar_url: "https://avatars.githubusercontent.com/u/123456",
    }))
    .mockResolvedValueOnce(jsonResponse([{
      email: "ada@example.com",
      primary: true,
      verified: true,
    }]));
}

describe("GitHub social OAuth provider", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("GITHUB_CLIENT_ID", "github-client-id");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "github-client-secret");
    vi.stubGlobal("fetch", successfulFetchMock());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("builds an authorization URL with state and PKCE", () => {
    const url = new URL(buildGitHubAuthorizationUrl({
      state, codeChallenge: challenge, redirectUri: callback,
    }));

    expect(url.origin).toBe("https://github.com");
    expect(url.pathname).toBe("/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("github-client-id");
    expect(url.searchParams.get("redirect_uri")).toBe(callback);
    expect(url.searchParams.get("state")).toBe(state);
    expect(url.searchParams.get("code_challenge")).toBe(challenge);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toBe("read:user user:email");
  });

  it("rejects malformed state and PKCE values", () => {
    expect(() => buildGitHubAuthorizationUrl({
      state: "bad", codeChallenge: challenge, redirectUri: callback,
    })).toThrow();

    expect(() => buildGitHubAuthorizationUrl({
      state, codeChallenge: "bad", redirectUri: callback,
    })).toThrow();
  });

  it("rejects an unsafe callback URL", () => {
    expect(() => buildGitHubAuthorizationUrl({
      state,
      codeChallenge: challenge,
      redirectUri: "https://attacker.example/api/v1/oauth/social/github/callback",
    })).toThrow();
  });

  it("rejects callback URLs with query parameters", () => {
    expect(() => buildGitHubAuthorizationUrl({
      state,
      codeChallenge: challenge,
      redirectUri: `${callback}?next=https://attacker.example`,
    })).toThrow();
  });

  it("exchanges the code and returns the verified primary email profile", async () => {
    const profile = await exchangeGitHubAuthorizationCode({
      code: "authorization-code",
      codeVerifier: verifier,
      redirectUri: callback,
    });

    expect(profile).toEqual({
      providerUserId: "123456",
      email: "ada@example.com",
      emailVerified: true,
      firstName: "Ada",
      lastName: "Lovelace",
      imageUrl: "https://avatars.githubusercontent.com/u/123456",
    });

    const calls = vi.mocked(fetch).mock.calls;
    expect(calls).toHaveLength(3);
    expect(calls[0]![0]).toBe("https://github.com/login/oauth/access_token");
    expect(String((calls[0]![1] as RequestInit).body)).toContain("code_verifier=");
    expect(calls[1]![0]).toBe("https://api.github.com/user");
    expect(calls[2]![0]).toBe("https://api.github.com/user/emails");
  });

  it("rejects an account without a verified primary email", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        access_token: "token", token_type: "bearer",
      }))
      .mockResolvedValueOnce(jsonResponse({ id: 123456 }))
      .mockResolvedValueOnce(jsonResponse([{
        email: "ada@example.com", primary: true, verified: false,
      }])));

    await expect(exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: verifier, redirectUri: callback,
    })).rejects.toThrow(/verified primary email/i);
  });

  it("rejects a verified secondary email when the primary is unverified", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        access_token: "token", token_type: "bearer",
      }))
      .mockResolvedValueOnce(jsonResponse({ id: 123456 }))
      .mockResolvedValueOnce(jsonResponse([
        { email: "unverified@example.com", primary: true, verified: false },
        { email: "verified@example.com", primary: false, verified: true },
      ])));

    await expect(exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: verifier, redirectUri: callback,
    })).rejects.toThrow(/verified primary email/i);
  });

  it("rejects malformed token responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      jsonResponse({ access_token: "", token_type: "bearer" }),
    ));

    await expect(exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: verifier, redirectUri: callback,
    })).rejects.toThrow(/valid access token/i);
  });

  it("rejects non-Bearer token responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      jsonResponse({ access_token: "token", token_type: "mac" }),
    ));

    await expect(exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: verifier, redirectUri: callback,
    })).rejects.toThrow(/valid access token/i);
  });

  it("rejects an invalid provider user ID", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        access_token: "token", token_type: "bearer",
      }))
      .mockResolvedValueOnce(jsonResponse({ id: "123456" }))
      .mockResolvedValueOnce(jsonResponse([])));

    await expect(exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: verifier, redirectUri: callback,
    })).rejects.toThrow(/invalid user profile/i);
  });

  it("rejects failed token and profile requests", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      jsonResponse({ error: "bad_verification_code" }, 401),
    ));

    await expect(exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: verifier, redirectUri: callback,
    })).rejects.toThrow(/code exchange failed/i);

    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        access_token: "token", token_type: "bearer",
      }))
      .mockResolvedValueOnce(jsonResponse({}, 401))
      .mockResolvedValueOnce(jsonResponse([])));

    await expect(exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: verifier, redirectUri: callback,
    })).rejects.toThrow(/profile verification failed/i);
  });

  it("rejects malformed callback parameters before fetching", async () => {
    const fetchMock = vi.mocked(fetch);

    await expect(exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: "invalid", redirectUri: callback,
    })).rejects.toThrow(/callback parameters/i);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("discards non-HTTPS avatar URLs", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        access_token: "token", token_type: "bearer",
      }))
      .mockResolvedValueOnce(jsonResponse({
        id: 123456,
        name: "Ada Lovelace",
        avatar_url: "http://avatars.example/avatar.png",
      }))
      .mockResolvedValueOnce(jsonResponse([{
        email: "ada@example.com", primary: true, verified: true,
      }])));

    const profile = await exchangeGitHubAuthorizationCode({
      code: "authorization-code", codeVerifier: verifier, redirectUri: callback,
    });

    expect(profile.imageUrl).toBeNull();
  });
});
