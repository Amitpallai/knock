import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KnockClient, KnockError } from "../src/client";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, String(value));
  }
}

let storage: MemoryStorage;
let assign: ReturnType<typeof vi.fn>;
let replaceState: ReturnType<typeof vi.fn>;

function createClient(
  overrides: Partial<ConstructorParameters<typeof KnockClient>[0]> = {},
) {
  return new KnockClient({
    baseUrl: "http://localhost:3000",
    environmentId: "env_test_123",
    redirectUri: "http://localhost:4000/api/auth/callback",
    ...overrides,
  });
}

function validTokenResponse() {
  return {
    access_token: "access-token-test",
    token_type: "Bearer",
    expires_in: 300,
    refresh_token: "r".repeat(43),
    refresh_expires_in: 3600,
  };
}

beforeEach(() => {
  storage = new MemoryStorage();
  assign = vi.fn();
  replaceState = vi.fn();

  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("document", { title: "Knock test" });
  vi.stubGlobal("window", {
    location: {
      href: "http://localhost:4000/",
      origin: "http://localhost:4000",
      assign,
    },
    history: {
      replaceState,
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("KnockClient configuration", () => {
  it("accepts a valid local development configuration", () => {
    expect(() => createClient()).not.toThrow();
  });

  it("rejects an insecure non-local Knock URL", () => {
    expect(() =>
      createClient({ baseUrl: "http://auth.example.com" }),
    ).toThrowError(KnockError);
  });

  it("rejects base URLs with a path and invalid timeout values", () => {
    expect(() =>
      createClient({ baseUrl: "http://localhost:3000/knock" }),
    ).toThrowError(/base URL/);

    expect(() =>
      createClient({ fetchTimeoutMs: 1 }),
    ).toThrowError(/fetchTimeoutMs/);
  });

  it("rejects an insecure non-local callback URL", () => {
    expect(() =>
      createClient({
        redirectUri: "http://customer.example.com/callback",
      }),
    ).toThrowError(KnockError);
  });

  it("rejects duplicate and unsupported OAuth scopes", () => {
    expect(() =>
      createClient({ scopes: ["profile:read", "profile:read"] }),
    ).toThrowError(/OAuth scopes are invalid/);

    expect(() =>
      createClient({ scopes: ["unknown:scope" as never] }),
    ).toThrowError(/OAuth scopes are invalid/);
  });
});

describe("OAuth sign-in and sign-up", () => {
  it("starts hosted sign-in with state and an S256 PKCE challenge", async () => {
    const client = createClient({
      scopes: ["profile:read", "email:read"],
    });

    await client.signIn();

    expect(assign).toHaveBeenCalledOnce();

    const target = new URL(assign.mock.calls[0][0] as string);

    expect(target.pathname).toBe("/oauth/sign-in");
    expect(target.searchParams.get("response_type")).toBe("code");
    expect(target.searchParams.get("client_id")).toBe("env_test_123");
    expect(target.searchParams.get("redirect_uri")).toBe(
      "http://localhost:4000/api/auth/callback",
    );
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(target.searchParams.get("scope")).toBe(
      "profile:read email:read",
    );
    expect(target.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(target.searchParams.get("code_challenge")).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );

    const transaction = JSON.parse(
      storage.getItem("knock.oauth.transaction") ?? "{}",
    );

    expect(transaction.state).toBe(target.searchParams.get("state"));
    expect(transaction.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(typeof transaction.createdAt).toBe("number");
  });

  it("starts hosted sign-up on the dedicated registration route", async () => {
    const client = createClient();

    await client.signUp();

    const target = new URL(assign.mock.calls[0][0] as string);

    expect(target.pathname).toBe("/oauth/sign-up");
    expect(target.searchParams.get("response_type")).toBe("code");
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
  });
});

describe("OAuth callback", () => {
  it("exchanges a valid authorization code and initializes the session", async () => {
    const state = "s".repeat(43);
    const verifier = "v".repeat(43);

    storage.setItem(
      "knock.oauth.transaction",
      JSON.stringify({
        state,
        verifier,
        createdAt: Date.now(),
      }),
    );

    (window as unknown as { location: { href: string } }).location.href =
      `http://localhost:4000/api/auth/callback?code=authorization-code&state=${state}`;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(validTokenResponse()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient();
    await client.initialize();

    expect(fetchMock).toHaveBeenCalledOnce();

    const [requestUrl, requestInit] = fetchMock.mock.calls[0] as [
      string,
      RequestInit,
    ];

    expect(requestUrl).toContain("/api/v1/oauth/token");
    expect(requestInit.method).toBe("POST");
    expect(String(requestInit.body)).toContain(
      "grant_type=authorization_code",
    );
    expect(String(requestInit.body)).toContain(
      "code_verifier=" + verifier,
    );

    expect(replaceState).toHaveBeenCalledOnce();
    expect(client.getSnapshot().isLoaded).toBe(true);
    expect(client.getSnapshot().isSignedIn).toBe(true);
    expect(client.getSnapshot().session?.userId).toBeNull();
    expect(await client.getAccessToken()).toBe("access-token-test");
    expect(storage.getItem("knock.oauth.transaction")).toBeNull();
  });

  it("rejects duplicate callback parameters without exchanging a code", async () => {
    const state = "s".repeat(43);

    storage.setItem(
      "knock.oauth.transaction",
      JSON.stringify({
        state,
        verifier: "v".repeat(43),
        createdAt: Date.now(),
      }),
    );

    (window as unknown as { location: { href: string } }).location.href =
      `http://localhost:4000/callback?code=one&code=two&state=${state}`;

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient();
    await client.initialize();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.getSnapshot().isSignedIn).toBe(false);
    expect(client.getSnapshot().error?.message).toContain(
      "duplicate parameters",
    );
  });

  it("rejects a callback with an invalid state", async () => {
    storage.setItem(
      "knock.oauth.transaction",
      JSON.stringify({
        state: "expected-state",
        verifier: "v".repeat(43),
        createdAt: Date.now(),
      }),
    );

    (window as unknown as { location: { href: string } }).location.href =
      "http://localhost:4000/callback?code=authorization-code&state=wrong-state";

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const client = createClient();
    await client.initialize();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.getSnapshot().error?.message).toContain(
      "OAuth state validation failed",
    );
  });

  it("preserves an existing session and pending transaction on an invalid error callback", async () => {
    const now = Date.now();
    storage.setItem(
      "knock.oauth.transaction",
      JSON.stringify({
        state: "legitimate-state",
        verifier: "v".repeat(43),
        createdAt: now,
      }),
    );
    storage.setItem(
      "knock.react.tokens",
      JSON.stringify({
        accessToken: "existing-access-token",
        refreshToken: "r".repeat(43),
        accessTokenExpiresAt: now + 300_000,
        refreshTokenExpiresAt: now + 3_600_000,
      }),
    );
    (window as unknown as { location: { href: string } }).location.href =
      "http://localhost:4000/callback?error=access_denied&state=attacker-state";

    const client = createClient({ tokenStorage: "sessionStorage" });
    await client.initialize();

    expect(client.getSnapshot().isSignedIn).toBe(true);
    expect(client.getSnapshot().error).toMatchObject({ code: "INVALID_STATE" });
    expect(storage.getItem("knock.oauth.transaction")).not.toBeNull();
    expect(storage.getItem("knock.react.tokens")).not.toBeNull();
  });

  it("rejects fractional token lifetimes from the token endpoint", async () => {
    const state = "s".repeat(43);
    storage.setItem(
      "knock.oauth.transaction",
      JSON.stringify({
        state,
        verifier: "v".repeat(43),
        createdAt: Date.now(),
      }),
    );
    (window as unknown as { location: { href: string } }).location.href =
      `http://localhost:4000/callback?code=authorization-code&state=${state}`;

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ ...validTokenResponse(), expires_in: 1.5 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const client = createClient();
    await client.initialize();

    expect(client.getSnapshot().isSignedIn).toBe(false);
    expect(client.getSnapshot().error?.message).toContain(
      "could not complete the token request",
    );
  });
});

describe("Client state", () => {
  it("notifies subscribers when initialization completes", async () => {
    const client = createClient();
    const listener = vi.fn();

    const unsubscribe = client.subscribe(listener);

    await client.initialize();

    expect(listener).toHaveBeenCalled();
    expect(client.getSnapshot().isLoaded).toBe(true);

    unsubscribe();
    listener.mockClear();

    await client.initialize();

    expect(listener).not.toHaveBeenCalled();
  });

  it("shares the same initialization promise across repeated calls", () => {
    const client = createClient();

    const first = client.initialize();
    const second = client.initialize();

    expect(first).toBe(second);
  });
});
describe("Refresh and persistent sessions", () => {
  it("automatically rotates an access token that is nearly expired", async () => {
    const state = "s".repeat(43);

    storage.setItem(
      "knock.oauth.transaction",
      JSON.stringify({
        state,
        verifier: "v".repeat(43),
        createdAt: Date.now(),
      }),
    );

    (window as unknown as { location: { href: string } }).location.href =
      `http://localhost:4000/callback?code=authorization-code&state=${state}`;

    const firstTokens = {
      ...validTokenResponse(),
      access_token: "short-lived-access-token",
      expires_in: 1,
    };

    const rotatedTokens = {
      ...validTokenResponse(),
      access_token: "rotated-access-token",
    };

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(firstTokens), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify(rotatedTokens), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }));

    vi.stubGlobal("fetch", fetchMock);

    const client = createClient();
    await client.initialize();

    expect(fetchMock).toHaveBeenCalledTimes(2);

    const refreshBody = String(fetchMock.mock.calls[1][1]?.body);
    expect(refreshBody).toContain("grant_type=refresh_token");
    expect(refreshBody).toContain("refresh_token=");

    expect(await client.getAccessToken()).toBe("rotated-access-token");
    expect(client.getSnapshot().isSignedIn).toBe(true);
  });

  it("restores a valid session from sessionStorage", async () => {
    const state = "s".repeat(43);

    storage.setItem(
      "knock.oauth.transaction",
      JSON.stringify({
        state,
        verifier: "v".repeat(43),
        createdAt: Date.now(),
      }),
    );

    (window as unknown as { location: { href: string } }).location.href =
      `http://localhost:4000/callback?code=authorization-code&state=${state}`;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(validTokenResponse()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const firstClient = createClient({ tokenStorage: "sessionStorage" });
    await firstClient.initialize();

    expect(firstClient.getSnapshot().isSignedIn).toBe(true);
    expect(storage.getItem("knock.react.tokens")).not.toBeNull();

    // Simulate the browser being on the clean callback URL after navigation.
    (window as unknown as { location: { href: string } }).location.href =
      "http://localhost:4000/dashboard";

    fetchMock.mockClear();

    const secondClient = createClient({ tokenStorage: "sessionStorage" });
    await secondClient.initialize();

    expect(secondClient.getSnapshot().isLoaded).toBe(true);
    expect(secondClient.getSnapshot().isSignedIn).toBe(true);
    expect(await secondClient.getAccessToken()).toBe("access-token-test");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Sign-out", () => {
  it("revokes the refresh token and clears local session state", async () => {
    const state = "s".repeat(43);

    storage.setItem(
      "knock.oauth.transaction",
      JSON.stringify({
        state,
        verifier: "v".repeat(43),
        createdAt: Date.now(),
      }),
    );

    (window as unknown as { location: { href: string } }).location.href =
      `http://localhost:4000/callback?code=authorization-code&state=${state}`;

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(validTokenResponse()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    vi.stubGlobal("fetch", fetchMock);

    const client = createClient();
    await client.initialize();

    expect(client.getSnapshot().isSignedIn).toBe(true);

    await client.signOut();

    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [revokeUrl, revokeInit] = fetchMock.mock.calls[1] as [
      string,
      RequestInit,
    ];

    expect(revokeUrl).toContain("/api/v1/oauth/revoke");
    expect(String(revokeInit.body)).toContain("token_type_hint=refresh_token");
    expect(String(revokeInit.body)).toContain("token=");

    expect(client.getSnapshot().isLoaded).toBe(true);
    expect(client.getSnapshot().isSignedIn).toBe(false);
    expect(client.getSnapshot().user).toBeNull();
    expect(client.getSnapshot().session).toBeNull();
    expect(await client.getAccessToken()).toBeNull();
    expect(storage.getItem("knock.react.tokens")).toBeNull();
    expect(storage.getItem("knock.oauth.transaction")).toBeNull();
    expect(storage.getItem("knock.after-sign-in")).toBeNull();
  });
});