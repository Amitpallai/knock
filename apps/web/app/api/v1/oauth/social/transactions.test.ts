import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  getdel: vi.fn(),
  connect: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  getRedisClient: () => ({
    status: "wait",
    connect: mocks.connect,
    set: mocks.set,
    getdel: mocks.getdel,
  }),
}));

import {
  consumeSocialOAuthTransaction,
  createSocialOAuthTransaction,
} from "@/lib/social-oauth-transactions";
import type { HostedOAuthContext } from "@/lib/hosted-oauth";

const context: HostedOAuthContext = {
  environmentId: "env_test_123",
  environmentName: "Development",
  applicationName: "Test Application",
  redirectUri: "https://client.example.com/callback",
  state: "client-state-value",
  codeChallenge: "a".repeat(43),
  signInMethods: ["password", "email_otp", "magic_link", "google", "github"],
  scopes: ["profile:read", "email:read"],
};

describe("social OAuth transactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.set.mockResolvedValue("OK");
    mocks.getdel.mockResolvedValue(null);
    mocks.connect.mockResolvedValue(undefined);
  });

  it("creates a random state and stores a short-lived transaction in Redis", async () => {
    const result = await createSocialOAuthTransaction({
      provider: "google",
      context,
    });

    expect(result.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.authorizationUrlParameters.codeChallenge).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
    expect(result.authorizationUrlParameters.codeChallengeMethod).toBe("S256");
    expect(result.authorizationUrlParameters.nonce).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );

    expect(mocks.connect).toHaveBeenCalledOnce();
    expect(mocks.set).toHaveBeenCalledOnce();

    const setCall = mocks.set.mock.calls[0];
    expect(setCall).toBeDefined();
    const [key, serialized, expiryMode, ttl, onlyIfAbsent] = setCall!;

    expect(key).toMatch(/^knock:social-oauth:v1:[a-f0-9]{64}$/);
    expect(expiryMode).toBe("EX");
    expect(ttl).toBe(600);
    expect(onlyIfAbsent).toBe("NX");

    const stored = JSON.parse(serialized);
    expect(stored.provider).toBe("google");
    expect(stored.context).toEqual(context);
    expect(stored.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored.nonce).toBe(
      result.authorizationUrlParameters.nonce,
    );
    expect(serialized).not.toContain(result.state);
  });

  it("rejects a Redis state collision instead of reusing a transaction", async () => {
    mocks.set.mockResolvedValue(null);

    await expect(
      createSocialOAuthTransaction({
        provider: "github",
        context,
      }),
    ).rejects.toThrow("Unable to create social OAuth transaction.");
  });

  it("atomically consumes a valid transaction for the expected provider", async () => {
    const stored = {
      provider: "github",
      context,
      codeVerifier: "v".repeat(43),
      nonce: "n".repeat(43),
    };

    mocks.getdel.mockResolvedValue(JSON.stringify(stored));

    const result = await consumeSocialOAuthTransaction({
      state: "s".repeat(43),
      expectedProvider: "github",
    });

    expect(result).toEqual(stored);
    expect(mocks.getdel).toHaveBeenCalledOnce();
    expect(mocks.getdel.mock.calls[0]?.[0]).toMatch(
      /^knock:social-oauth:v1:[a-f0-9]{64}$/,
    );
  });

  it("returns null for expired, missing, or already-consumed state", async () => {
    mocks.getdel.mockResolvedValue(null);

    const result = await consumeSocialOAuthTransaction({
      state: "s".repeat(43),
      expectedProvider: "google",
    });

    expect(result).toBeNull();
  });

  it("rejects a transaction issued for a different provider", async () => {
    mocks.getdel.mockResolvedValue(JSON.stringify({
      provider: "google",
      context,
      codeVerifier: "v".repeat(43),
      nonce: "n".repeat(43),
    }));

    const result = await consumeSocialOAuthTransaction({
      state: "s".repeat(43),
      expectedProvider: "github",
    });

    expect(result).toBeNull();
  });

  it("rejects malformed state without contacting Redis", async () => {
    const result = await consumeSocialOAuthTransaction({
      state: "invalid",
      expectedProvider: "google",
    });

    expect(result).toBeNull();
    expect(mocks.getdel).not.toHaveBeenCalled();
  });

  it("rejects malformed transaction data after consuming its state", async () => {
    mocks.getdel.mockResolvedValue(JSON.stringify({
      provider: "google",
      context,
      codeVerifier: "not-a-valid-verifier",
      nonce: "n".repeat(43),
    }));

    const result = await consumeSocialOAuthTransaction({
      state: "s".repeat(43),
      expectedProvider: "google",
    });

    expect(result).toBeNull();
    expect(mocks.getdel).toHaveBeenCalledOnce();
  });
});
