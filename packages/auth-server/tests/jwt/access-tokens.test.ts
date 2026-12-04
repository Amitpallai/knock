import { createCipheriv, createHash, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  signingKeyFindFirst: vi.fn(),
  authSessionFindFirst: vi.fn(),
  serviceAccountFindUnique: vi.fn(),
  serviceAccountFindFirst: vi.fn(),
  serviceAccountUpdateMany: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    signingKey: {
      findFirst: mocks.signingKeyFindFirst,
    },
    authSession: {
      findFirst: mocks.authSessionFindFirst,
    },
    serviceAccount: {
      findUnique: mocks.serviceAccountFindUnique,
      findFirst: mocks.serviceAccountFindFirst,
      updateMany: mocks.serviceAccountUpdateMany,
    },
  },
}));

import {
  issueAccessToken,
  verifyAccessToken,
  issueServiceAccountAccessToken,
  verifyServiceAccountAccessToken,
} from "../../src/jwt/access-tokens";

const encryptionKey = Buffer.alloc(32, 7);

const keyPair = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

function encryptPrivateKey(privateKey: string) {
  const iv = Buffer.alloc(12, 3);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const ciphertext = Buffer.concat([
    cipher.update(privateKey, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

const signingKey = {
  kid: "kid_test_123",
  algorithm: "RS256",
  publicKey: keyPair.publicKey,
  privateKeyEncrypted: encryptPrivateKey(keyPair.privateKey),
  active: true,
  rotatedAt: null as Date | null,
  expiresAt: null as Date | null,
};

const session = {
  id: "session_test_123",
  environmentId: "env_test_123",
  userId: "user_test_123",
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  user: {
    id: "user_test_123",
    email: "test@example.com",
    username: "tester",
    firstName: "Test",
    lastName: "User",
    imageUrl: null,
    emailVerifiedAt: null,
  },
};

const input = {
  environmentId: "env_test_123",
  userId: "user_test_123",
  sessionId: "session_test_123",
  sessionExpiresAt: session.expiresAt,
};
describe("access token issuance and verification", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();

    process.env.KNOCK_SIGNING_KEY_ENCRYPTION_KEY =
      encryptionKey.toString("base64");

    signingKey.active = true;
    signingKey.rotatedAt = null;
    signingKey.expiresAt = null;

    mocks.signingKeyFindFirst.mockResolvedValue(signingKey);
    mocks.authSessionFindFirst.mockResolvedValue(session);
  });

  it("issues and verifies an RS256 access token", async () => {
    const issued = await issueAccessToken(input);

    expect(issued.accessToken.split(".")).toHaveLength(3);
    expect(issued.tokenType).toBe("Bearer");
    expect(issued.expiresIn).toBeGreaterThan(0);
    expect(issued.expiresIn).toBeLessThanOrEqual(300);

    const verified = await verifyAccessToken(
      issued.accessToken,
      input.environmentId,
    );

    expect(verified).not.toBeNull();
    expect(verified?.claims).toMatchObject({
      iss: "knock:env_test_123",
      aud: "knock:env_test_123",
      sub: input.userId,
      sid: input.sessionId,
    });
    expect(verified?.session.user.email).toBe("test@example.com");
  });

  it("issues short-lived impersonation tokens with paired actor claims", async () => {
    const issued = await issueAccessToken({
      ...input,
      scopes: ["profile:read"],
      ttlSeconds: 60,
      impersonation: {
        id: "impersonation_123",
        actorPlatformUserId: "platform_owner_123",
      },
    });

    expect(issued.expiresIn).toBeLessThanOrEqual(60);

    const verified = await verifyAccessToken(
      issued.accessToken,
      input.environmentId,
    );
    expect(verified?.claims).toMatchObject({
      scope: "profile:read",
      impersonation_id: "impersonation_123",
      impersonated_by: "platform_owner_123",
    });
  });

  it("rejects access-token lifetimes above the normal token limit", async () => {
    await expect(
      issueAccessToken({ ...input, ttlSeconds: 301 }),
    ).rejects.toMatchObject({ code: "INVALID_TOKEN" });
    expect(mocks.signingKeyFindFirst).not.toHaveBeenCalled();
  });

  it("rejects a modified signature", async () => {
    const issued = await issueAccessToken(input);
    const parts = issued.accessToken.split(".");
    const signature = parts[2] ?? "";
    const replacement = signature[0] === "A" ? "B" : "A";

    parts[2] = replacement + signature.slice(1);

    const verified = await verifyAccessToken(
      parts.join("."),
      input.environmentId,
    );

    expect(verified).toBeNull();
  });

  it("rejects malformed tokens", async () => {
    await expect(
      verifyAccessToken("not-a-jwt", input.environmentId),
    ).resolves.toBeNull();

    await expect(
      verifyAccessToken("", input.environmentId),
    ).resolves.toBeNull();

    await expect(
      verifyAccessToken("a.b.c", input.environmentId),
    ).resolves.toBeNull();
  });

  it("rejects tokens issued for another environment", async () => {
    const issued = await issueAccessToken(input);

    const verified = await verifyAccessToken(
      issued.accessToken,
      "env_other_456",
    );

    expect(verified).toBeNull();
    expect(mocks.signingKeyFindFirst).toHaveBeenCalledTimes(1);
  });

  it("rejects expired tokens", async () => {
    const issued = await issueAccessToken(input);
    const parts = issued.accessToken.split(".");
    const payload = JSON.parse(
      Buffer.from(parts[1]!, "base64url").toString("utf8"),
    );

    payload.exp = Math.floor(Date.now() / 1000) - 60;
    parts[1] = Buffer.from(JSON.stringify(payload)).toString("base64url");

    const verified = await verifyAccessToken(
      parts.join("."),
      input.environmentId,
    );

    expect(verified).toBeNull();
    expect(mocks.signingKeyFindFirst).toHaveBeenCalledTimes(1);
  });

  it("rejects tokens when the database session is revoked or missing", async () => {
    const issued = await issueAccessToken(input);
    mocks.authSessionFindFirst.mockResolvedValue(null);

    const verified = await verifyAccessToken(
      issued.accessToken,
      input.environmentId,
    );

    expect(verified).toBeNull();
  });

  it("accepts tokens signed by a rotated key while it remains valid", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now - 10_000);
    const issued = await issueAccessToken(input);

    clock.mockReturnValue(now);
    signingKey.active = false;
    signingKey.rotatedAt = new Date(now - 5_000);

    const verified = await verifyAccessToken(
      issued.accessToken,
      input.environmentId,
    );

    expect(verified).not.toBeNull();
  });

  it("rejects a token issued after its signing key was rotated", async () => {
    const issued = await issueAccessToken(input);

    signingKey.active = false;
    signingKey.rotatedAt = new Date(Date.now() - 10_000);

    const verified = await verifyAccessToken(
      issued.accessToken,
      input.environmentId,
    );

    expect(verified).toBeNull();
  });

  it("rejects tokens signed by a manually deactivated key", async () => {
    const issued = await issueAccessToken(input);

    signingKey.active = false;
    signingKey.rotatedAt = null;

    const verified = await verifyAccessToken(
      issued.accessToken,
      input.environmentId,
    );

    expect(verified).toBeNull();
  });

  it("rejects a signing key that has expired", async () => {
    const issued = await issueAccessToken(input);

    signingKey.active = false;
    signingKey.rotatedAt = new Date();
    signingKey.expiresAt = new Date(Date.now() - 1000);

    const verified = await verifyAccessToken(
      issued.accessToken,
      input.environmentId,
    );

    expect(verified).toBeNull();
  });

  it("limits access-token lifetime to the session expiration", async () => {
    const shortSession = {
      ...input,
      sessionExpiresAt: new Date(Date.now() + 30_000),
    };

    const issued = await issueAccessToken(shortSession);

    expect(issued.expiresIn).toBeLessThanOrEqual(30);
  });

  it("issues and verifies a service-account token without treating it as a user token", async () => {
    const clientId = "af_svc_abcdefghijklmnopqrstuvwx";
    const clientSecret = "af_svc_secret_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
    const secretHash = createHash("sha256")
      .update(clientSecret, "utf8")
      .digest("hex");

    const account = {
      id: "svc_test_123",
      environmentId: "env_test_123",
      clientId,
      secretHash,
      scopes: ["profile:read"],
      expiresAt: null,
      revokedAt: null,
    };

    mocks.serviceAccountFindUnique.mockResolvedValue(account);
    mocks.serviceAccountUpdateMany.mockResolvedValue({ count: 1 });
    mocks.serviceAccountFindFirst.mockResolvedValue({
      id: account.id,
      clientId: account.clientId,
      environmentId: account.environmentId,
      scopes: account.scopes,
      expiresAt: null,
      revokedAt: null,
    });

    const issued = await issueServiceAccountAccessToken({
      clientId,
      clientSecret,
    });

    expect(issued.tokenType).toBe("Bearer");
    expect(issued.expiresIn).toBeGreaterThan(0);
    expect(issued.expiresIn).toBeLessThanOrEqual(300);

    const verified = await verifyServiceAccountAccessToken(
      issued.accessToken,
      "env_test_123",
    );

    expect(verified?.claims).toMatchObject({
      iss: "knock:env_test_123",
      aud: "knock:env_test_123",
      sub: clientId,
      client_id: clientId,
      service_account_id: account.id,
      token_use: "service_account",
      scope: "profile:read",
    });

    // Service-account tokens must never authenticate as user sessions.
    await expect(
      verifyAccessToken(issued.accessToken, "env_test_123"),
    ).resolves.toBeNull();

    signingKey.active = false;
    signingKey.rotatedAt = new Date(Date.now() - 10_000);

    await expect(
      verifyServiceAccountAccessToken(issued.accessToken, "env_test_123"),
    ).resolves.toBeNull();
  });

});