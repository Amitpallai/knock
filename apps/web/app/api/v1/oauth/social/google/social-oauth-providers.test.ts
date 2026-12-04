import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const joseMocks = vi.hoisted(() => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

vi.mock("jose", () => ({
  createRemoteJWKSet: joseMocks.createRemoteJWKSet,
  jwtVerify: joseMocks.jwtVerify,
}));

import {
  buildGoogleAuthorizationUrl,
  exchangeGoogleAuthorizationCode,
  getSocialOAuthCallbackUrl,
} from "@/lib/social-oauth-providers";

const STATE = "A".repeat(43);
const NONCE = "B".repeat(43);
const CHALLENGE = "C".repeat(43);
const VERIFIER = "D".repeat(43);
const CALLBACK =
  "http://localhost:3000/api/v1/oauth/social/google/callback";

const validPayload = {
  sub: "google-subject-123",
  iss: "https://accounts.google.com",
  aud: "google-client-id",
  exp: 2000000000,
  iat: 1900000000,
  nonce: NONCE,
  email: "Person@Example.com",
  email_verified: true,
  name: "Test Person",
  given_name: "Test",
  family_name: "Person",
  picture: "https://example.com/avatar.png",
};

describe("Google social OAuth provider helpers", () => {
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const originalClientId = process.env.GOOGLE_CLIENT_ID;
  const originalClientSecret = process.env.GOOGLE_CLIENT_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.GOOGLE_CLIENT_ID = "google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "google-client-secret";
    vi.stubEnv("NODE_ENV", "test");
    joseMocks.jwtVerify.mockResolvedValue({ payload: validPayload });
  });

  afterEach(() => {
    if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;

    if (originalClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = originalClientId;

    if (originalClientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = originalClientSecret;

    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("builds a fixed provider callback URL", () => {
    expect(getSocialOAuthCallbackUrl("google")).toBe(CALLBACK);
    expect(getSocialOAuthCallbackUrl("github")).toBe(
      "http://localhost:3000/api/v1/oauth/social/github/callback",
    );
  });

  it("rejects an untrusted production HTTP origin", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => getSocialOAuthCallbackUrl("google")).toThrow(
      /trusted HTTPS origin/,
    );
  });

  it("rejects callback base URLs containing paths or credentials", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://user:pass@example.com/path";
    expect(() => getSocialOAuthCallbackUrl("google")).toThrow();
  });

  it("rejects a missing application base URL", () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    expect(() => getSocialOAuthCallbackUrl("google")).toThrow(
      /NEXT_PUBLIC_APP_URL/,
    );
  });

  it("builds a Google authorization URL with OIDC and PKCE", () => {
    const result = new URL(
      buildGoogleAuthorizationUrl({
        state: STATE,
        nonce: NONCE,
        codeChallenge: CHALLENGE,
        redirectUri: CALLBACK,
      }),
    );

    expect(result.origin + result.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(result.searchParams.get("client_id")).toBe("google-client-id");
    expect(result.searchParams.get("redirect_uri")).toBe(CALLBACK);
    expect(result.searchParams.get("response_type")).toBe("code");
    expect(result.searchParams.get("scope")).toBe("openid email profile");
    expect(result.searchParams.get("state")).toBe(STATE);
    expect(result.searchParams.get("nonce")).toBe(NONCE);
    expect(result.searchParams.get("code_challenge")).toBe(CHALLENGE);
    expect(result.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("rejects malformed state, nonce, or PKCE challenge", () => {
    expect(() => buildGoogleAuthorizationUrl({
      state: "bad",
      nonce: NONCE,
      codeChallenge: CHALLENGE,
      redirectUri: CALLBACK,
    })).toThrow();

    expect(() => buildGoogleAuthorizationUrl({
      state: STATE,
      nonce: "bad",
      codeChallenge: CHALLENGE,
      redirectUri: CALLBACK,
    })).toThrow();

    expect(() => buildGoogleAuthorizationUrl({
      state: STATE,
      nonce: NONCE,
      codeChallenge: "bad",
      redirectUri: CALLBACK,
    })).toThrow();
  });

  it("rejects a callback URL with an unexpected path", () => {
    expect(() => buildGoogleAuthorizationUrl({
      state: STATE,
      nonce: NONCE,
      codeChallenge: CHALLENGE,
      redirectUri: "https://example.com/untrusted",
    })).toThrow();
  });

  it("exchanges a code and validates the Google ID token claims", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id_token: "mock.id.token" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const profile = await exchangeGoogleAuthorizationCode({
      code: "authorization-code",
      codeVerifier: VERIFIER,
      nonce: NONCE,
      redirectUri: CALLBACK,
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(options.method).toBe("POST");
    expect(options.cache).toBe("no-store");

    const body = new URLSearchParams(String(options.body));
    expect(body.get("code")).toBe("authorization-code");
    expect(body.get("code_verifier")).toBe(VERIFIER);
    expect(body.get("redirect_uri")).toBe(CALLBACK);

    expect(joseMocks.jwtVerify).toHaveBeenCalledWith(
      "mock.id.token",
      "mock-jwks",
      expect.objectContaining({
        audience: "google-client-id",
        algorithms: ["RS256"],
      }),
    );

    expect(profile).toEqual({
      providerUserId: "google-subject-123",
      email: "person@example.com",
      emailVerified: true,
      firstName: "Test",
      lastName: "Person",
      imageUrl: "https://example.com/avatar.png",
    });
  });

  it("rejects an invalid nonce or unverified email claim", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id_token: "mock.id.token" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    joseMocks.jwtVerify.mockResolvedValueOnce({
      payload: { ...validPayload, nonce: "wrong-nonce" },
    });

    await expect(exchangeGoogleAuthorizationCode({
      code: "authorization-code",
      codeVerifier: VERIFIER,
      nonce: NONCE,
      redirectUri: CALLBACK,
    })).rejects.toThrow(/identity verification/);

    joseMocks.jwtVerify.mockResolvedValueOnce({
      payload: { ...validPayload, email_verified: false },
    });

    await expect(exchangeGoogleAuthorizationCode({
      code: "authorization-code",
      codeVerifier: VERIFIER,
      nonce: NONCE,
      redirectUri: CALLBACK,
    })).rejects.toThrow(/identity verification/);
  });

  it("rejects failed token exchanges and malformed token responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({}),
    }));

    await expect(exchangeGoogleAuthorizationCode({
      code: "authorization-code",
      codeVerifier: VERIFIER,
      nonce: NONCE,
      redirectUri: CALLBACK,
    })).rejects.toThrow(/exchange failed/);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: "not-an-id-token" }),
    }));

    await expect(exchangeGoogleAuthorizationCode({
      code: "authorization-code",
      codeVerifier: VERIFIER,
      nonce: NONCE,
      redirectUri: CALLBACK,
    })).rejects.toThrow(/valid ID token/);
  });

  it("rejects invalid callback parameters before making a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(exchangeGoogleAuthorizationCode({
      code: "",
      codeVerifier: VERIFIER,
      nonce: NONCE,
      redirectUri: CALLBACK,
    })).rejects.toThrow();

    await expect(exchangeGoogleAuthorizationCode({
      code: "authorization-code",
      codeVerifier: "bad",
      nonce: NONCE,
      redirectUri: CALLBACK,
    })).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not trust non-HTTPS profile image URLs", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id_token: "mock.id.token" }),
    }));

    joseMocks.jwtVerify.mockResolvedValueOnce({
      payload: { ...validPayload, picture: "javascript:alert(1)" },
    });

    const profile = await exchangeGoogleAuthorizationCode({
      code: "authorization-code",
      codeVerifier: VERIFIER,
      nonce: NONCE,
      redirectUri: CALLBACK,
    });

    expect(profile.imageUrl).toBeNull();
  });
});
