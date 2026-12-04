import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  values: new Map<string, string>(),
  connect: vi.fn(),
  getdel: vi.fn(),
  set: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  getRedisClient: () => ({
    status: "ready",
    connect: mocks.connect,
    getdel: mocks.getdel,
    set: mocks.set,
  }),
}));

import {
  consumeEnterpriseSsoTransaction,
  createEnterpriseSsoTransaction,
} from "@/lib/enterprise-sso-transactions";
import type { HostedOAuthContext } from "@/lib/hosted-oauth";

const context: HostedOAuthContext = {
  environmentId: "env_123",
  environmentName: "Production",
  applicationName: "Example",
  redirectUri: "https://example.com/callback",
  state: "oauth-state",
  codeChallenge: "a".repeat(43),
  signInMethods: ["password", "email_otp", "magic_link", "google", "github"],
  scopes: ["profile:read"],
};

describe("enterprise SSO transactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.values.clear();
    mocks.set.mockImplementation(
      async (
        key: string,
        value: string,
        ...options: Array<string | number>
      ) => {
        if (options.includes("NX") && mocks.values.has(key)) return null;
        mocks.values.set(key, value);
        return "OK";
      },
    );
    mocks.getdel.mockImplementation(async (key: string) => {
      const value = mocks.values.get(key) ?? null;
      mocks.values.delete(key);
      return value;
    });
  });

  it("binds a one-time transaction to a protocol and returns a PKCE challenge", async () => {
    const transaction = await createEnterpriseSsoTransaction({
      organizationId: "org_123",
      connectionId: "connection_123",
      protocol: "OIDC",
      domain: "example.com",
      context,
    });

    expect(transaction.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(transaction.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.set).toHaveBeenCalledWith(
      expect.stringMatching(/^knock:enterprise-sso:v1:/),
      expect.any(String),
      "EX",
      600,
      "NX",
    );

    const restored = await consumeEnterpriseSsoTransaction({
      state: transaction.state,
      protocol: "OIDC",
    });

    expect(restored).toMatchObject({
      organizationId: "org_123",
      connectionId: "connection_123",
      protocol: "OIDC",
      domain: "example.com",
      context,
    });
    expect(transaction.codeChallenge).toBe(
      createHash("sha256")
        .update(restored!.codeVerifier, "utf8")
        .digest("base64url"),
    );
    await expect(
      consumeEnterpriseSsoTransaction({
        state: transaction.state,
        protocol: "OIDC",
      }),
    ).resolves.toBeNull();
  });

  it("rejects malformed or wrong-protocol callback states", async () => {
    expect(
      await consumeEnterpriseSsoTransaction({
        state: "invalid",
        protocol: "OIDC",
      }),
    ).toBeNull();

    const transaction = await createEnterpriseSsoTransaction({
      organizationId: "org_123",
      connectionId: "connection_123",
      protocol: "OIDC",
      domain: "example.com",
      context,
    });

    expect(
      await consumeEnterpriseSsoTransaction({
        state: transaction.state,
        protocol: "SAML",
      }),
    ).toBeNull();
  });
});
