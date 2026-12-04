import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  getdel: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  getRedisClient: () => ({
    set: mocks.set,
    getdel: mocks.getdel,
  }),
}));

import {
  consumeSocialAccountLinkTransaction,
  createSocialAccountLinkTransaction,
} from "@/lib/social-account-link-transactions";

describe("social account link transactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.set.mockResolvedValue("OK");
    mocks.getdel.mockResolvedValue(null);
  });

  it("creates random state and stores a session-bound transaction", async () => {
    const result = await createSocialAccountLinkTransaction({
      provider: "google",
      environmentId: "env_test",
      userId: "user_test",
      sessionId: "session_test",
    });

    expect(result.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.expiresIn).toBe(600);

    expect(mocks.set).toHaveBeenCalledOnce();

    const [key, serialized, expiryMode, ttl, onlyIfAbsent] =
      mocks.set.mock.calls[0]!;

    expect(key).toMatch(
      /^knock:social-account-link:v1:[A-Za-z0-9_-]{43}$/,
    );
    expect(expiryMode).toBe("EX");
    expect(ttl).toBe(600);
    expect(onlyIfAbsent).toBe("NX");

    const stored = JSON.parse(serialized);
    expect(stored).toMatchObject({
      provider: "google",
      environmentId: "env_test",
      userId: "user_test",
      sessionId: "session_test",
    });
    expect(stored.codeVerifier).toBe(result.codeVerifier);
    expect(stored.nonce).toBe(result.nonce);
    expect(serialized).not.toContain(result.state);
  });

  it("rejects a Redis state collision", async () => {
    mocks.set.mockResolvedValue(null);

    await expect(
      createSocialAccountLinkTransaction({
        provider: "github",
        environmentId: "env_test",
        userId: "user_test",
        sessionId: "session_test",
      }),
    ).rejects.toThrow("Unable to create a unique social account link transaction.");
  });

  it("atomically consumes a transaction for its expected provider", async () => {
    const stored = {
      provider: "github",
      environmentId: "env_test",
      userId: "user_test",
      sessionId: "session_test",
      codeVerifier: "v".repeat(43),
      nonce: "n".repeat(43),
    };

    mocks.getdel.mockResolvedValue(JSON.stringify(stored));

    const result = await consumeSocialAccountLinkTransaction({
      state: "s".repeat(43),
      expectedProvider: "github",
    });

    expect(result).toEqual(stored);
    expect(mocks.getdel).toHaveBeenCalledOnce();
    expect(mocks.getdel.mock.calls[0]?.[0]).toMatch(
      /^knock:social-account-link:v1:[A-Za-z0-9_-]{43}$/,
    );
  });

  it("returns null for missing, expired, or already-consumed state", async () => {
    mocks.getdel.mockResolvedValue(null);

    await expect(
      consumeSocialAccountLinkTransaction({
        state: "s".repeat(43),
        expectedProvider: "google",
      }),
    ).resolves.toBeNull();
  });

  it("rejects a transaction created for another provider", async () => {
    mocks.getdel.mockResolvedValue(JSON.stringify({
      provider: "google",
      environmentId: "env_test",
      userId: "user_test",
      sessionId: "session_test",
      codeVerifier: "v".repeat(43),
      nonce: "n".repeat(43),
    }));

    await expect(
      consumeSocialAccountLinkTransaction({
        state: "s".repeat(43),
        expectedProvider: "github",
      }),
    ).resolves.toBeNull();
  });

  it("rejects malformed state without contacting Redis", async () => {
    await expect(
      consumeSocialAccountLinkTransaction({
        state: "invalid",
        expectedProvider: "google",
      }),
    ).resolves.toBeNull();

    expect(mocks.getdel).not.toHaveBeenCalled();
  });

  it("rejects malformed stored transaction data", async () => {
    mocks.getdel.mockResolvedValue(JSON.stringify({
      provider: "google",
      environmentId: "env_test",
      userId: "user_test",
      sessionId: "session_test",
      codeVerifier: "invalid",
      nonce: "n".repeat(43),
    }));

    await expect(
      consumeSocialAccountLinkTransaction({
        state: "s".repeat(43),
        expectedProvider: "google",
      }),
    ).resolves.toBeNull();

    expect(mocks.getdel).toHaveBeenCalledOnce();
  });
});