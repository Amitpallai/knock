import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environmentFindFirst: vi.fn(),
  signingKeyCreate: vi.fn(),
  signingKeyFindMany: vi.fn(),
  signingKeyFindFirst: vi.fn(),
  signingKeyUpdateMany: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    environment: { findFirst: mocks.environmentFindFirst },
    signingKey: {
      create: mocks.signingKeyCreate,
      findMany: mocks.signingKeyFindMany,
      findFirst: mocks.signingKeyFindFirst,
      updateMany: mocks.signingKeyUpdateMany,
    },
    $transaction: mocks.transaction,
  },
}));

import {
  createSigningKey,
  deactivateSigningKey,
  getEnvironmentJwks,
  listSigningKeys,
  rotateSigningKey,
  SigningKeyError,
} from "../../src/signing-keys/signing-keys";

const environment = {
  id: "env_123",
  application: {
    id: "app_123",
    name: "Demo",
    workspace: { members: [{ role: "OWNER" }] },
  },
};

const metadata = {
  id: "sk_123",
  kid: "kid_123",
  algorithm: "RS256",
  active: true,
  createdAt: new Date(),
  expiresAt: null,
  rotatedAt: null,
};

describe("signing key management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.Knock_SIGNING_KEY_ENCRYPTION_KEY =
      Buffer.alloc(32, 7).toString("base64");
    mocks.environmentFindFirst.mockResolvedValue(environment);
    mocks.signingKeyCreate.mockResolvedValue(metadata);
    mocks.signingKeyFindMany.mockResolvedValue([]);
    mocks.signingKeyFindFirst.mockResolvedValue({ id: "sk_123" });
    mocks.signingKeyUpdateMany.mockResolvedValue({ count: 1 });
    mocks.transaction.mockImplementation(async (callback) =>
      callback({
        signingKey: {
          updateMany: mocks.signingKeyUpdateMany,
          create: mocks.signingKeyCreate,
        },
      }),
    );
  });

  it("rejects invalid IDs before querying the database", async () => {
    await expect(
      listSigningKeys({ userId: " ", environmentId: "env_123" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("scopes environment access to workspace membership", async () => {
    await listSigningKeys({ userId: "user_123", environmentId: "env_123" });
    expect(mocks.environmentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "env_123",
          application: {
            workspace: { members: { some: { userId: "user_123" } } },
          },
        },
      }),
    );
  });

  it("does not expose keys to users outside the workspace", async () => {
    mocks.environmentFindFirst.mockResolvedValue(null);
    await expect(
      listSigningKeys({ userId: "outsider", environmentId: "env_123" }),
    ).rejects.toBeInstanceOf(SigningKeyError);
    expect(mocks.signingKeyFindMany).not.toHaveBeenCalled();
  });

  it("creates an RSA signing key and stores an encrypted private key", async () => {
    await createSigningKey({ userId: "user_123", environmentId: "env_123" });
    const data = mocks.signingKeyCreate.mock.calls[0][0].data;
    expect(data.algorithm).toBe("RS256");
    expect(data.publicKey).toContain("BEGIN PUBLIC KEY");
    expect(data.privateKeyEncrypted).toMatch(/^v1\./);
    expect(data.privateKeyEncrypted).not.toContain("BEGIN PRIVATE KEY");
    expect(data.active).toBe(true);
  });

  it("requires a configured 32-byte encryption key", async () => {
    delete process.env.Knock_SIGNING_KEY_ENCRYPTION_KEY;
    await expect(
      createSigningKey({ userId: "user_123", environmentId: "env_123" }),
    ).rejects.toMatchObject({ code: "CONFIGURATION" });
    expect(mocks.signingKeyCreate).not.toHaveBeenCalled();
  });

  it.each(["BILLING", "VIEWER"])(
    "prevents %s members from managing signing keys",
    async (role) => {
      mocks.environmentFindFirst.mockResolvedValue({
        ...environment,
        application: {
          ...environment.application,
          workspace: { members: [{ role }] },
        },
      });

      await expect(
        createSigningKey({ userId: "user_123", environmentId: "env_123" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(mocks.signingKeyCreate).not.toHaveBeenCalled();
    },
  );

  it("rotates transactionally and retains the previous public key", async () => {
    await rotateSigningKey({ userId: "user_123", environmentId: "env_123" });
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.signingKeyUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { environmentId: "env_123", active: true },
        data: expect.objectContaining({ active: false, rotatedAt: expect.any(Date) }),
      }),
    );
    expect(mocks.signingKeyCreate).toHaveBeenCalledOnce();
  });

  it("deactivates only an active key in the selected environment", async () => {
    const result = await deactivateSigningKey({
      userId: "user_123",
      environmentId: "env_123",
      signingKeyId: "sk_123",
    });
    expect(result).toEqual({ success: true });
    expect(mocks.signingKeyUpdateMany).toHaveBeenCalledWith({
      where: { id: "sk_123", environmentId: "env_123", active: true },
      data: { active: false, rotatedAt: null },
    });
  });

  it("returns public JWK fields without private key material", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const pair = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    mocks.signingKeyFindMany.mockResolvedValue([
      { kid: "kid_public", algorithm: "RS256", publicKey: pair.publicKey },
    ]);

    const result = await getEnvironmentJwks("env_123");
    expect(result.keys[0]).toMatchObject({
      kty: "RSA",
      use: "sig",
      alg: "RS256",
      kid: "kid_public",
    });
    expect(result.keys[0]).toHaveProperty("n");
    expect(result.keys[0]).toHaveProperty("e");
    expect(result.keys[0]).not.toHaveProperty("d");
    expect(mocks.signingKeyFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            expect.objectContaining({
              rotatedAt: { gt: expect.any(Date) },
            }),
          ]),
        }),
      }),
    );
  });
});