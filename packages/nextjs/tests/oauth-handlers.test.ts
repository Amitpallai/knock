import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createKnockOAuthHandlers } from "../src/oauth-handlers";

const options = {
  baseUrl: "http://localhost:3000",
  environmentId: "env_test_123",
  redirectUri: "http://localhost:4000/api/auth/callback",
  cookieSecret: "test-cookie-secret-that-is-at-least-32-characters",
  afterSignInUrl: "/dashboard",
};

function makeRequest(
  path: string,
  method = "GET",
  headers?: Record<string, string>,
) {
  return new NextRequest(`http://localhost:4000${path}`, {
    method,
    headers,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("@knock/nextjs OAuth handlers", () => {
  it("creates a sign-in redirect with state and PKCE S256", async () => {
    const handlers = createKnockOAuthHandlers({
      ...options,
      scopes: ["profile:read", "email:read"],
    });

    const response = await handlers.signIn.GET(
      makeRequest("/api/auth/sign-in"),
    );

    expect(response.status).toBe(303);

    const location = response.headers.get("location");
    expect(location).toBeTruthy();

    const target = new URL(location!);
    expect(target.origin).toBe("http://localhost:3000");
    expect(target.pathname).toBe("/oauth/sign-in");
    expect(target.searchParams.get("response_type")).toBe("code");
    expect(target.searchParams.get("client_id")).toBe(options.environmentId);
    expect(target.searchParams.get("redirect_uri")).toBe(options.redirectUri);
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(target.searchParams.get("scope")).toBe(
      "profile:read email:read",
    );
    expect(target.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(target.searchParams.get("code_challenge")).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );

    const cookie = response.cookies.get("knock_access_token_oauth");
    expect(cookie?.value).toBeTruthy();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.path).toBe("/");
  });

  it("creates a sign-up redirect using the configured sign-up path", async () => {
    const handlers = createKnockOAuthHandlers({
      ...options,
      signUpPath: "/custom/sign-up",
    });

    const response = await handlers.signUp.GET(
      makeRequest("/api/auth/sign-up"),
    );

    expect(response.status).toBe(303);
    expect(new URL(response.headers.get("location")!).pathname).toBe(
      "/custom/sign-up",
    );
  });

  it("rejects refresh requests without same-origin evidence", async () => {
    const handlers = createKnockOAuthHandlers(options);

    const response = await handlers.refresh.POST(
      makeRequest("/api/auth/refresh", "POST"),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Cross-origin request rejected.",
    });
  });

  it("rejects refresh requests with a hostile Origin", async () => {
    const handlers = createKnockOAuthHandlers(options);

    const response = await handlers.refresh.POST(
      makeRequest("/api/auth/refresh", "POST", {
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      }),
    );

    expect(response.status).toBe(403);
  });

  it("rejects cross-site sign-out requests", async () => {
    const handlers = createKnockOAuthHandlers(options);

    const response = await handlers.signOut.POST(
      makeRequest("/api/auth/sign-out", "POST", {
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      }),
    );

    expect(response.status).toBe(403);
  });

  it("allows a same-origin refresh request and clears invalid-session cookies", async () => {
    const handlers = createKnockOAuthHandlers(options);

    const response = await handlers.refresh.POST(
      makeRequest("/api/auth/refresh", "POST", {
        origin: "http://localhost:4000",
        "sec-fetch-site": "same-origin",
      }),
    );

    expect(response.status).toBe(303);
    expect(new URL(response.headers.get("location")!).searchParams.get(
      "knock_error",
    )).toBe("session_expired");

    const cookies = response.cookies.getAll();
    expect(cookies.map((cookie) => cookie.name)).toEqual(
      expect.arrayContaining([
        "knock_access_token",
        "knock_access_token_refresh",
        "knock_access_token_oauth",
      ]),
    );
    expect(cookies.every((cookie) => cookie.value === "")).toBe(true);
  });

  it("allows same-origin sign-out and clears all authentication cookies", async () => {
    const handlers = createKnockOAuthHandlers(options);

    const response = await handlers.signOut.POST(
      makeRequest("/api/auth/sign-out", "POST", {
        origin: "http://localhost:4000",
        "sec-fetch-site": "same-origin",
      }),
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "http://localhost:4000/",
    );

    const cookies = response.cookies.getAll();
    expect(cookies.map((cookie) => cookie.name)).toEqual(
      expect.arrayContaining([
        "knock_access_token",
        "knock_access_token_refresh",
        "knock_access_token_oauth",
      ]),
    );
    expect(cookies.every((cookie) => cookie.value === "")).toBe(true);
  });

  it("rejects weak cookie secrets", () => {
    expect(() =>
      createKnockOAuthHandlers({
        ...options,
        cookieSecret: "too-short",
      }),
    ).toThrow("Knock cookieSecret must contain at least 32 characters.");
  });

  it("rejects insecure non-local redirect URIs", () => {
    expect(() =>
      createKnockOAuthHandlers({
        ...options,
        redirectUri: "http://example.com/callback",
      }),
    ).toThrow("HTTP redirectUri is only allowed for local development.");
  });

  it("rejects cross-origin sign-in paths and return URLs", () => {
    expect(() =>
      createKnockOAuthHandlers({
        ...options,
        signInPath: "https://attacker.example/sign-in",
      }),
    ).toThrow(/signInPath must be a same-origin path/);

    expect(() =>
      createKnockOAuthHandlers({
        ...options,
        afterSignOutUrl: "https://attacker.example/",
      }),
    ).toThrow(/application origin/);
  });

  it("rejects invalid fetch timeouts", () => {
    expect(() =>
      createKnockOAuthHandlers({
        ...options,
        fetchTimeoutMs: 1,
      }),
    ).toThrow(/fetchTimeoutMs/);
  });

  it("requires __Host- cookie names in production", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(() =>
      createKnockOAuthHandlers({
        ...options,
        cookieName: "custom_access",
      }),
    ).toThrow("Production Knock cookies must use the __Host- prefix.");
  });

  it("rejects unsupported OAuth scopes", () => {
    expect(() =>
      createKnockOAuthHandlers({
        ...options,
        scopes: ["admin:all" as "profile:read"],
      }),
    ).toThrow("Knock scopes contain an unsupported value.");
  });

  it("rejects duplicate OAuth scopes", () => {
    expect(() =>
      createKnockOAuthHandlers({
        ...options,
        scopes: ["profile:read", "profile:read"],
      }),
    ).toThrow("Knock scopes contain an unsupported value.");
  });
});