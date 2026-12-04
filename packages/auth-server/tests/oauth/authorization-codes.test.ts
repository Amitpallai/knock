import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    environment: {
      findFirst: vi.fn(),
    },
    oAuthRedirectUri: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      deleteMany: vi.fn(),
    },
    authSession: {
      findFirst: vi.fn(),
    },
    authAuthorizationCode: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  tx: {
    authAuthorizationCode: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    authSession: {
      findFirst: vi.fn(),
    },
    authRefreshToken: {
      create: vi.fn().mockResolvedValue({ id: "refresh_record_123" }),
    },
  },
  issueAccessToken: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("../../src/jwt/access-tokens", () => ({
  issueAccessToken: mocks.issueAccessToken,
}));

import {
  AuthorizationCodeError,
  createAuthorizationCode,
  deleteOAuthRedirectUri,
  listOAuthRedirectUris,
  redeemAuthorizationCode,
  registerOAuthRedirectUri,
} from "../../src/oauth/authorization-codes";

const environmentId = "env_test_123";
const userId = "user_test_123";
const sessionId = "session_test_123";
const redirectUri = "http://localhost:3000/auth/callback";
const verifier = "a".repeat(43);
const challenge = createHash("sha256")
  .update(verifier, "ascii")
  .digest("base64url");
const authorizationCode = "A".repeat(43);

const authorizationCodeRecord = {
  id: "code_record_123",
  environmentId,
  userId,
  sessionId,
  codeChallenge: challenge,
  scopes: ["profile:read"],
};

const sessionExpiry = new Date(Date.now() + 60_000);

function setupValidRedemption() {
  mocks.tx.authAuthorizationCode.findFirst.mockResolvedValue(
    authorizationCodeRecord,
  );
  mocks.tx.authAuthorizationCode.updateMany.mockResolvedValue({
    count: 1,
  });
  mocks.tx.authSession.findFirst.mockResolvedValue({
    expiresAt: sessionExpiry,
  });

  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );

  mocks.issueAccessToken.mockResolvedValue({
    accessToken: "signed-access-token",
    expiresAt: new Date(Date.now() + 300_000),
  });
}

describe("OAuth redirect URI management", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.prisma.environment.findFirst.mockResolvedValue({
      id: environmentId,
      application: {
        id: "app_test_123",
        name: "Test application",
        workspace: {
          members: [{ role: "OWNER" }],
        },
      },
    });
  });

  it("registers a valid local redirect URI", async () => {
    const record = {
      id: "redirect_123",
      environmentId,
      uri: redirectUri,
      createdAt: new Date(),
    };

    mocks.prisma.oAuthRedirectUri.create.mockResolvedValue(record);

    await expect(
      registerOAuthRedirectUri({ userId, environmentId, uri: redirectUri }),
    ).resolves.toEqual(record);

    expect(mocks.prisma.oAuthRedirectUri.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { environmentId, uri: redirectUri },
      }),
    );
  });

  it("rejects an insecure non-local redirect URI", async () => {
    await expect(
      registerOAuthRedirectUri({
        userId,
        environmentId,
        uri: "http://example.com/callback",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.oAuthRedirectUri.create).not.toHaveBeenCalled();
  });

  it("rejects redirect URIs containing a fragment", async () => {
    await expect(
      registerOAuthRedirectUri({
        userId,
        environmentId,
        uri: "https://example.com/callback#fragment",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("maps duplicate URI database errors to INVALID_INPUT", async () => {
    mocks.prisma.oAuthRedirectUri.create.mockRejectedValue({
      code: "P2002",
    });

    await expect(
      registerOAuthRedirectUri({ userId, environmentId, uri: redirectUri }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("lists redirect URIs for an environment", async () => {
    mocks.prisma.oAuthRedirectUri.findMany.mockResolvedValue([]);

    await expect(listOAuthRedirectUris({ userId, environmentId })).resolves.toEqual([]);

    expect(mocks.prisma.oAuthRedirectUri.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { environmentId },
        orderBy: { createdAt: "asc" },
      }),
    );
  });

  it("deletes a redirect URI scoped to its environment", async () => {
    mocks.prisma.oAuthRedirectUri.deleteMany.mockResolvedValue({
      count: 1,
    });

    await expect(
      deleteOAuthRedirectUri({
        userId,
        environmentId,
        redirectUriId: "redirect_123",
      }),
    ).resolves.toEqual({ deleted: true });

    expect(mocks.prisma.oAuthRedirectUri.deleteMany).toHaveBeenCalledWith({
      where: {
        id: "redirect_123",
        environmentId,
      },
    });
  });

  it("prevents VIEWER members from registering redirect URIs", async () => {
    mocks.prisma.environment.findFirst.mockResolvedValue({
      id: environmentId,
      application: {
        id: "app_test_123",
        name: "Test application",
        workspace: { members: [{ role: "VIEWER" }] },
      },
    });

    await expect(
      registerOAuthRedirectUri({
        userId,
        environmentId,
        uri: redirectUri,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.prisma.oAuthRedirectUri.create).not.toHaveBeenCalled();
  });

  it("prevents BILLING members from deleting redirect URIs", async () => {
    mocks.prisma.environment.findFirst.mockResolvedValue({
      id: environmentId,
      application: {
        id: "app_test_123",
        name: "Test application",
        workspace: { members: [{ role: "BILLING" }] },
      },
    });

    await expect(
      deleteOAuthRedirectUri({
        userId,
        environmentId,
        redirectUriId: "redirect_123",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.prisma.oAuthRedirectUri.deleteMany).not.toHaveBeenCalled();
  });

  it("allows VIEWER members to list redirect URIs", async () => {
    mocks.prisma.environment.findFirst.mockResolvedValue({
      id: environmentId,
      application: {
        id: "app_test_123",
        name: "Test application",
        workspace: { members: [{ role: "VIEWER" }] },
      },
    });
    mocks.prisma.oAuthRedirectUri.findMany.mockResolvedValue([]);

    await expect(
      listOAuthRedirectUris({ userId, environmentId }),
    ).resolves.toEqual([]);

    expect(mocks.prisma.oAuthRedirectUri.findMany).toHaveBeenCalled();
  });

  it("denies access when the user is not a workspace member", async () => {
    mocks.prisma.environment.findFirst.mockResolvedValue(null);

    await expect(
      listOAuthRedirectUris({ userId, environmentId }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.prisma.oAuthRedirectUri.findMany).not.toHaveBeenCalled();
  });

  it("denies registration when the environment is inaccessible", async () => {
    mocks.prisma.environment.findFirst.mockResolvedValue(null);

    await expect(
      registerOAuthRedirectUri({
        userId,
        environmentId,
        uri: redirectUri,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.prisma.oAuthRedirectUri.create).not.toHaveBeenCalled();
  });

  it("denies deletion when the environment is inaccessible", async () => {
    mocks.prisma.environment.findFirst.mockResolvedValue(null);

    await expect(
      deleteOAuthRedirectUri({
        userId,
        environmentId,
        redirectUriId: "redirect_123",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.prisma.oAuthRedirectUri.deleteMany).not.toHaveBeenCalled();
  });
});

describe("OAuth authorization-code creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stores only a hash of the generated authorization code", async () => {
    mocks.prisma.oAuthRedirectUri.findFirst.mockResolvedValue({
      id: "redirect_123",
    });
    mocks.prisma.authSession.findFirst.mockResolvedValue({
      id: sessionId,
    });
    mocks.prisma.authAuthorizationCode.create.mockResolvedValue({
      id: "code_record_123",
    });

    const result = await createAuthorizationCode({
      environmentId,
      userId,
      sessionId,
      redirectUri,
      codeChallenge: challenge,
      scopes: ["profile:read"],
    });

    expect(result.code).toBeTruthy();
    expect(result.code).not.toBe(
      mocks.prisma.authAuthorizationCode.create.mock.calls[0][0].data.codeHash,
    );

    const stored =
      mocks.prisma.authAuthorizationCode.create.mock.calls[0][0].data;

    expect(stored.codeHash).toBe(
      createHash("sha256").update(result.code, "utf8").digest("hex"),
    );
    expect(stored.codeHash).not.toBe(result.code);
    expect(stored.codeChallenge).toBe(challenge);
    expect(stored.codeChallengeMethod).toBe("S256");
    expect(stored.scopes).toEqual(["profile:read"]);
    expect(stored.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("rejects an unregistered redirect URI", async () => {
    mocks.prisma.oAuthRedirectUri.findFirst.mockResolvedValue(null);
    mocks.prisma.authSession.findFirst.mockResolvedValue({
      id: sessionId,
    });

    await expect(
      createAuthorizationCode({
        environmentId,
        userId,
        sessionId,
        redirectUri,
        codeChallenge: challenge,
        }),
    ).rejects.toMatchObject({
      code: "REDIRECT_URI_NOT_ALLOWED",
    });

    expect(mocks.prisma.authAuthorizationCode.create).not.toHaveBeenCalled();
  });

  it("rejects creation without a valid authenticated session", async () => {
    mocks.prisma.oAuthRedirectUri.findFirst.mockResolvedValue({
      id: "redirect_123",
    });
    mocks.prisma.authSession.findFirst.mockResolvedValue(null);

    await expect(
      createAuthorizationCode({
        environmentId,
        userId,
        sessionId,
        redirectUri,
        codeChallenge: challenge,
        }),
    ).rejects.toMatchObject({
      code: "INVALID_AUTHORIZATION_CODE",
    });
  });

  it("rejects an invalid PKCE challenge", async () => {
    await expect(
      createAuthorizationCode({
        environmentId,
        userId,
        sessionId,
        redirectUri,
        codeChallenge: "invalid",
        }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });
});

describe("OAuth authorization-code redemption", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupValidRedemption();
  });

  it("redeems a valid code and issues an access token", async () => {
    const result = await redeemAuthorizationCode({
      environmentId,
      code: authorizationCode,
      redirectUri,
      codeVerifier: verifier,
    });

    expect(result).toMatchObject({
      accessToken: "signed-access-token",
      userId,
    });

    expect(mocks.tx.authAuthorizationCode.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: authorizationCodeRecord.id,
          consumedAt: null,
        }),
      }),
    );

    expect(mocks.issueAccessToken).toHaveBeenCalledWith({
      environmentId,
      userId,
      sessionId,
      sessionExpiresAt: sessionExpiry,
      scopes: ["profile:read"],
    });
  });

  it("rejects an incorrect PKCE verifier without consuming the code", async () => {
    await expect(
      redeemAuthorizationCode({
        environmentId,
        code: authorizationCode,
        redirectUri,
        codeVerifier: "b".repeat(43),
      }),
    ).rejects.toMatchObject({
      code: "INVALID_AUTHORIZATION_CODE",
    });

    expect(mocks.tx.authAuthorizationCode.updateMany).not.toHaveBeenCalled();
    expect(mocks.issueAccessToken).not.toHaveBeenCalled();
  });

  it("rejects an unknown, expired, or already consumed code", async () => {
    mocks.tx.authAuthorizationCode.findFirst.mockResolvedValue(null);

    await expect(
      redeemAuthorizationCode({
        environmentId,
        code: authorizationCode,
        redirectUri,
        codeVerifier: verifier,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_AUTHORIZATION_CODE",
    });

    expect(mocks.issueAccessToken).not.toHaveBeenCalled();
  });

  it("rejects a code when the session is no longer valid", async () => {
    mocks.tx.authSession.findFirst.mockResolvedValue(null);

    await expect(
      redeemAuthorizationCode({
        environmentId,
        code: authorizationCode,
        redirectUri,
        codeVerifier: verifier,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_AUTHORIZATION_CODE",
    });

    expect(mocks.tx.authAuthorizationCode.updateMany).not.toHaveBeenCalled();
    expect(mocks.issueAccessToken).not.toHaveBeenCalled();
  });

  it("rejects malformed exchange input", async () => {
    await expect(
      redeemAuthorizationCode({
        environmentId,
        code: "short",
        redirectUri,
        codeVerifier: verifier,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("issues a token only for the request that wins the atomic consume", async () => {
    mocks.tx.authAuthorizationCode.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const input = {
      environmentId,
      code: authorizationCode,
      redirectUri,
      codeVerifier: verifier,
    };

    const results = await Promise.allSettled([
      redeemAuthorizationCode(input),
      redeemAuthorizationCode(input),
    ]);

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);

    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);

    // Both requests can prepare a token, but only one can consume the code.
    expect(mocks.issueAccessToken).toHaveBeenCalledTimes(2);
  });
  it("does not consume the code when access-token signing fails", async () => {
    mocks.issueAccessToken.mockRejectedValueOnce(
      new Error("Signing key configuration unavailable"),
    );

    await expect(
      redeemAuthorizationCode({
        environmentId,
        code: authorizationCode,
        redirectUri,
        codeVerifier: verifier,
      }),
    ).rejects.toThrow("Signing key configuration unavailable");

    // Only the initial validation transaction should have run.
    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.tx.authAuthorizationCode.updateMany).not.toHaveBeenCalled();
  });

  it("does not consume the code if the session becomes invalid before finalization", async () => {
    mocks.tx.authSession.findFirst
      .mockResolvedValueOnce({ expiresAt: sessionExpiry })
      .mockResolvedValueOnce(null);

    await expect(
      redeemAuthorizationCode({
        environmentId,
        code: authorizationCode,
        redirectUri,
        codeVerifier: verifier,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_AUTHORIZATION_CODE",
    });

    expect(mocks.issueAccessToken).toHaveBeenCalledTimes(1);
    expect(mocks.tx.authAuthorizationCode.updateMany).not.toHaveBeenCalled();
  });
});