import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KnockAccessTokenClaims } from "@knock/sessions";

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  redirect: vi.fn(),
  verifyAccessToken: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@knock/sessions", () => ({
  createKnockSessionVerifier: () => ({
    verifyAccessToken: mocks.verifyAccessToken,
  }),
}));

import { createKnockNextjs } from "../src";

const token = "verified-access-token";
const claims: KnockAccessTokenClaims = {
  iss: "knock:env_test",
  aud: "knock:env_test",
  sub: "user_test",
  sid: "session_test",
  scope: "profile:read email:read",
  iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 300,
};

function createSdk() {
  return createKnockNextjs({
    baseUrl: "https://auth.example.com",
    environmentId: "env_test",
  });
}

describe("@knock/nextjs server SDK", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cookies.mockResolvedValue({
      get: vi.fn().mockReturnValue({ value: token }),
    });
    mocks.verifyAccessToken.mockResolvedValue(claims);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns verified server sessions and access tokens", async () => {
    const sdk = createSdk();

    await expect(sdk.auth()).resolves.toMatchObject({
      userId: "user_test",
      sessionId: "session_test",
      scopes: ["profile:read", "email:read"],
    });
    await expect(sdk.getAccessToken()).resolves.toBe(token);
  });

  it("fetches and validates the current user using the verified token", async () => {
    const user = {
      id: "user_test",
      firstName: "Ada",
      lastName: "Lovelace",
      username: "ada",
      imageUrl: null,
      email: "ada@example.com",
      emailVerified: true,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ user }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const sdk = createSdk();

    await expect(sdk.currentUser()).resolves.toEqual(user);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: `Bearer ${token}`,
        }),
        cache: "no-store",
      }),
    );
  });

  it("rejects malformed Knock user responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ user: { id: "user_test" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    await expect(createSdk().currentUser()).rejects.toMatchObject({
      name: "KnockApiError",
      status: 502,
    });
  });

  it("returns null for invalid server tokens", async () => {
    mocks.verifyAccessToken.mockResolvedValue(null);

    const sdk = createSdk();

    await expect(sdk.auth()).resolves.toBeNull();
    await expect(sdk.getAccessToken()).resolves.toBeNull();
    await expect(sdk.currentUser()).resolves.toBeNull();
  });
});
