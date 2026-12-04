import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    authSession: {
      findFirst: vi.fn(),
    },
    authRefreshToken: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  tx: {
    authSession: {
      updateMany: vi.fn(),
    },
    authRefreshToken: {
      updateMany: vi.fn(),
      create: vi.fn(),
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
  createRefreshToken,
  createRefreshTokenInTransaction,
  revokeRefreshToken,
  rotateRefreshToken,
  RefreshTokenError,
} from "../../src/sessions/refresh-tokens";

const environmentId = "env_test_123";
const sessionId = "session_test_123";
const userId = "user_test_123";
const familyId = "family_test_123";
const rawToken = "R".repeat(43);
const now = Date.now();
const sessionExpiry = new Date(now + 60 * 60 * 1000);

const activeSession = {
  id: sessionId,
  environmentId,
  userId,
  expiresAt: sessionExpiry,
  revokedAt: null,
  user: { disabledAt: null, emailVerifiedAt: new Date(now - 60_000) },
};

function existingToken(overrides: Record<string, unknown> = {}) {
  return {
    id: "refresh_record_123",
    environmentId,
    sessionId,
    familyId,
    tokenHash: createHash("sha256").update(rawToken).digest("hex"),
    scopes: ["profile:read", "email:read"],
    expiresAt: new Date(now + 30 * 60 * 1000),
    consumedAt: null,
    revokedAt: null,
    session: activeSession,
    ...overrides,
  };
}

function setupTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );

  mocks.tx.authRefreshToken.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.authSession.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.authRefreshToken.create.mockResolvedValue({
    id: "next_refresh_record",
  });

  mocks.issueAccessToken.mockResolvedValue({
    accessToken: "signed-access-token",
    expiresIn: 300,
  });
}

describe("refresh-token creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a random refresh token and stores only its SHA-256 hash", async () => {
    mocks.prisma.authSession.findFirst.mockResolvedValue({
      id: sessionId,
      expiresAt: sessionExpiry,
    });
    mocks.prisma.authRefreshToken.create.mockResolvedValue({
      id: "refresh_record_123",
    });

    const result = await createRefreshToken({
      environmentId,
      sessionId,
      scopes: ["profile:read"],
    });

    expect(result.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const stored = mocks.prisma.authRefreshToken.create.mock.calls[0][0].data;

    expect(stored.tokenHash).toBe(
      createHash("sha256").update(result.refreshToken).digest("hex"),
    );
    expect(stored.tokenHash).not.toBe(result.refreshToken);
    expect(stored.scopes).toEqual(["profile:read"]);
    expect(stored.familyId).toBeTruthy();
  });

  it("rejects missing environment or session identifiers", async () => {
    await expect(
      createRefreshToken({
        environmentId: "",
        sessionId,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.prisma.authRefreshToken.create).not.toHaveBeenCalled();
  });

  it("rejects refresh lifetimes above the configured maximum", async () => {
    await expect(
      createRefreshToken({
        environmentId,
        sessionId,
        ttlSeconds: 91 * 24 * 60 * 60,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("rejects creation for an inactive session", async () => {
    mocks.prisma.authSession.findFirst.mockResolvedValue(null);

    await expect(
      createRefreshToken({ environmentId, sessionId }),
    ).rejects.toMatchObject({ code: "SESSION_REVOKED" });

    expect(mocks.prisma.authRefreshToken.create).not.toHaveBeenCalled();
  });

  it("creates a refresh token inside an existing transaction", async () => {
    const tx = {
      authRefreshToken: {
        create: vi.fn().mockResolvedValue({ id: "refresh_record_123" }),
      },
    };

    const result = await createRefreshTokenInTransaction(
      tx,
      {
        environmentId,
        sessionId,
        sessionExpiresAt: sessionExpiry,
        scopes: ["profile:read", "email:read"],
      },
    );

    expect(result.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tx.authRefreshToken.create).toHaveBeenCalledTimes(1);

    const stored = tx.authRefreshToken.create.mock.calls[0][0].data;
    expect(stored.environmentId).toBe(environmentId);
    expect(stored.sessionId).toBe(sessionId);
    expect(stored.scopes).toEqual(["profile:read", "email:read"]);
    expect(stored.tokenHash).toBe(
      createHash("sha256").update(result.refreshToken).digest("hex"),
    );
  });
});

describe("refresh-token rotation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupTransaction();
    mocks.prisma.authRefreshToken.findUnique.mockResolvedValue(
      existingToken(),
    );
  });

  it("rotates a valid token and preserves its scopes and family", async () => {
    const result = await rotateRefreshToken({
      environmentId,
      refreshToken: rawToken,
    });

    expect(result).toMatchObject({
      accessToken: "signed-access-token",
      tokenType: "Bearer",
      expiresIn: 300,
    });
    expect(result.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.refreshToken).not.toBe(rawToken);

    expect(mocks.issueAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId,
        userId,
        sessionId,
        scopes: ["profile:read", "email:read"],
      }),
    );

    expect(mocks.tx.authRefreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "refresh_record_123",
          consumedAt: null,
          revokedAt: null,
        }),
      }),
    );

    const nextToken =
      mocks.tx.authRefreshToken.create.mock.calls[0][0].data;

    expect(nextToken.familyId).toBe(familyId);
    expect(nextToken.scopes).toEqual(["profile:read", "email:read"]);
    expect(nextToken.tokenHash).toBe(
      createHash("sha256").update(result.refreshToken).digest("hex"),
    );
  });

  it("rejects malformed refresh-token input", async () => {
    await expect(
      rotateRefreshToken({
        environmentId,
        refreshToken: "invalid",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.prisma.authRefreshToken.findUnique).not.toHaveBeenCalled();
  });

  it("rejects a token belonging to another environment", async () => {
    mocks.prisma.authRefreshToken.findUnique.mockResolvedValue(
      existingToken({ environmentId: "another_environment" }),
    );

    await expect(
      rotateRefreshToken({
        environmentId,
        refreshToken: rawToken,
      }),
    ).rejects.toMatchObject({ code: "INVALID_GRANT" });

    expect(mocks.issueAccessToken).not.toHaveBeenCalled();
  });

  it("rejects an unknown refresh token", async () => {
    mocks.prisma.authRefreshToken.findUnique.mockResolvedValue(null);

    await expect(
      rotateRefreshToken({
        environmentId,
        refreshToken: rawToken,
      }),
    ).rejects.toMatchObject({ code: "INVALID_GRANT" });
  });

  it("rejects an expired refresh token", async () => {
    mocks.prisma.authRefreshToken.findUnique.mockResolvedValue(
      existingToken({ expiresAt: new Date(now - 60_000) }),
    );

    await expect(
      rotateRefreshToken({
        environmentId,
        refreshToken: rawToken,
      }),
    ).rejects.toMatchObject({ code: "INVALID_GRANT" });

    expect(mocks.issueAccessToken).not.toHaveBeenCalled();
  });

  it("rejects a token whose session has been revoked", async () => {
    mocks.prisma.authRefreshToken.findUnique.mockResolvedValue(
      existingToken({
        session: {
          ...activeSession,
          revokedAt: new Date(),
        },
      }),
    );

    await expect(
      rotateRefreshToken({
        environmentId,
        refreshToken: rawToken,
      }),
    ).rejects.toMatchObject({ code: "INVALID_GRANT" });
  });

  it("revokes the session and token family when a consumed token is reused", async () => {
    mocks.prisma.authRefreshToken.findUnique.mockResolvedValue(
      existingToken({ consumedAt: new Date(now - 1000) }),
    );

    await expect(
      rotateRefreshToken({
        environmentId,
        refreshToken: rawToken,
      }),
    ).rejects.toMatchObject({ code: "SESSION_REVOKED" });

    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);

    expect(mocks.tx.authSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: sessionId, revokedAt: null },
      }),
    );

    expect(mocks.tx.authRefreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environmentId,
          familyId,
          revokedAt: null,
        },
      }),
    );

    expect(mocks.issueAccessToken).not.toHaveBeenCalled();
  });

  it("revokes the session if another request wins the atomic rotation", async () => {
    mocks.tx.authRefreshToken.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValue({ count: 1 });

    const results = await Promise.allSettled([
      rotateRefreshToken({ environmentId, refreshToken: rawToken }),
      rotateRefreshToken({ environmentId, refreshToken: rawToken }),
    ]);

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);

    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);

    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: "fulfilled" }),
        expect.objectContaining({
          status: "rejected",
          reason: expect.objectContaining({ code: "SESSION_REVOKED" }),
        }),
      ]),
    );

    expect(mocks.tx.authSession.updateMany).toHaveBeenCalled();
    expect(mocks.tx.authRefreshToken.updateMany).toHaveBeenCalledTimes(3);
  });

  it("does not consume a refresh token when access-token signing fails", async () => {
    mocks.issueAccessToken.mockRejectedValueOnce(
      new Error("Signing key unavailable"),
    );

    await expect(
      rotateRefreshToken({
        environmentId,
        refreshToken: rawToken,
      }),
    ).rejects.toThrow("Signing key unavailable");

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.tx.authRefreshToken.updateMany).not.toHaveBeenCalled();
  });
});

describe("refresh-token revocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupTransaction();
  });

  it("revokes the session and every active token in the family", async () => {
    mocks.prisma.authRefreshToken.findUnique.mockResolvedValue(
      existingToken(),
    );

    await expect(
      revokeRefreshToken({ environmentId, refreshToken: rawToken }),
    ).resolves.toBe(true);

    expect(mocks.tx.authSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: sessionId, revokedAt: null },
      }),
    );

    expect(mocks.tx.authRefreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environmentId,
          familyId,
          revokedAt: null,
        },
      }),
    );
  });

  it("returns false for an unknown token", async () => {
    mocks.prisma.authRefreshToken.findUnique.mockResolvedValue(null);

    await expect(
      revokeRefreshToken({ environmentId, refreshToken: rawToken }),
    ).resolves.toBe(false);

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("returns false for malformed input", async () => {
    await expect(
      revokeRefreshToken({
        environmentId,
        refreshToken: "bad-token",
      }),
    ).resolves.toBe(false);

    expect(mocks.prisma.authRefreshToken.findUnique).not.toHaveBeenCalled();
  });
});