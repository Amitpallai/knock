import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environmentFindFirst: vi.fn(),
  serviceAccountCreate: vi.fn(),
  serviceAccountFindMany: vi.fn(),
  serviceAccountFindFirst: vi.fn(),
  serviceAccountFindUnique: vi.fn(),
  serviceAccountUpdateMany: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    environment: {
      findFirst: mocks.environmentFindFirst,
    },
    serviceAccount: {
      create: mocks.serviceAccountCreate,
      findMany: mocks.serviceAccountFindMany,
      findFirst: mocks.serviceAccountFindFirst,
      findUnique: mocks.serviceAccountFindUnique,
      updateMany: mocks.serviceAccountUpdateMany,
    },
  },
}));

import {
  ServiceAccountError,
  createServiceAccount,
  listServiceAccounts,
  revokeServiceAccount,
  rotateServiceAccountSecret,
  authenticateServiceAccount,
} from "../../src/service-accounts/service-accounts";

const environment = {
  id: "env_123",
  type: "DEVELOPMENT" as const,
  application: {
    id: "app_123",
    name: "Test Application",
    workspace: {
      members: [{ role: "OWNER" }],
    },
  },
};

const validClientId = "af_svc_abcdefghijklmnopqrstuvwx";
const validSecret = "af_svc_secret_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN";
const secretHash = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");

const account = {
  id: "svc_123",
  environmentId: "env_123",
  name: "Backend service",
  clientId: validClientId,
  secretHash: secretHash(validSecret),
  secretPrefix: validSecret.slice(0, 24),
  scopes: ["profile:read"],
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  expiresAt: null as Date | null,
  lastUsedAt: null as Date | null,
  revokedAt: null as Date | null,
};

const baseInput = {
  userId: "user_123",
  environmentId: "env_123",
};

describe("Service account management", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.environmentFindFirst.mockResolvedValue(environment);

    mocks.serviceAccountCreate.mockImplementation(async ({ data }) => ({
      id: "svc_123",
      name: data.name,
      clientId: data.clientId,
      secretPrefix: data.secretPrefix,
      scopes: data.scopes,
      createdAt: new Date(),
      expiresAt: data.expiresAt,
      lastUsedAt: null,
      revokedAt: null,
    }));

    mocks.serviceAccountFindMany.mockResolvedValue([]);
    mocks.serviceAccountFindFirst.mockResolvedValue({
      id: account.id,
      revokedAt: null,
      ...account,
    });
    mocks.serviceAccountFindUnique.mockResolvedValue(account);
    mocks.serviceAccountUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("rejects invalid names before database access", async () => {
    await expect(
      createServiceAccount({
        ...baseInput,
        name: "x",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("rejects invalid or duplicate scopes", async () => {
    await expect(
      createServiceAccount({
        ...baseInput,
        name: "Backend service",
        scopes: ["admin:all"],
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      createServiceAccount({
        ...baseInput,
        name: "Backend service",
        scopes: ["profile:read", "profile:read"],
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.serviceAccountCreate).not.toHaveBeenCalled();
  });

  it("creates credentials and stores only the secret hash", async () => {
    const result = await createServiceAccount({
      ...baseInput,
      name: "  Backend service  ",
      scopes: ["profile:read", "email:read"],
    });

    expect(result.serviceAccount.name).toBe("Backend service");
    expect(result.clientSecret).toMatch(
      /^af_svc_secret_[A-Za-z0-9_-]{40,100}$/,
    );
    expect(result.serviceAccount).not.toHaveProperty("secretHash");

    const createCall = mocks.serviceAccountCreate.mock.calls[0][0];

    expect(createCall.data.clientId).toMatch(/^af_svc_[A-Za-z0-9_-]{20,100}$/);
    expect(createCall.data.secretHash).toBe(secretHash(result.clientSecret));
    expect(createCall.data.secretPrefix).toBe(
      result.clientSecret.slice(0, 24),
    );
    expect(createCall.data).not.toHaveProperty("secret");
    expect(createCall.data.scopes).toEqual([
      "profile:read",
      "email:read",
    ]);
  });

  it("scopes environment access to workspace membership", async () => {
    await listServiceAccounts(baseInput);

    expect(mocks.environmentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "env_123",
          application: {
            workspace: {
              members: {
                some: { userId: "user_123" },
              },
            },
          },
        },
      }),
    );
  });

  it("prevents unauthorized workspace roles from creating accounts", async () => {
    mocks.environmentFindFirst.mockResolvedValue({
      ...environment,
      application: {
        ...environment.application,
        workspace: { members: [{ role: "VIEWER" }] },
      },
    });

    await expect(
      createServiceAccount({
        ...baseInput,
        name: "Backend service",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.serviceAccountCreate).not.toHaveBeenCalled();
  });

  it("rejects users outside the workspace", async () => {
    mocks.environmentFindFirst.mockResolvedValue(null);

    await expect(
      listServiceAccounts({
        userId: "outsider",
        environmentId: "env_123",
      }),
    ).rejects.toBeInstanceOf(ServiceAccountError);

    expect(mocks.serviceAccountFindMany).not.toHaveBeenCalled();
  });

  it("lists accounts without exposing secret hashes", async () => {
    mocks.serviceAccountFindMany.mockResolvedValue([{
      id: account.id,
      name: account.name,
      clientId: account.clientId,
      secretPrefix: account.secretPrefix,
      scopes: account.scopes,
      createdAt: account.createdAt,
      expiresAt: null,
      lastUsedAt: null,
      revokedAt: null,
    }]);

    const result = await listServiceAccounts(baseInput);

    expect(result.environment).toMatchObject({
      id: "env_123",
      type: "DEVELOPMENT",
      applicationId: "app_123",
      applicationName: "Test Application",
    });

    expect(result.serviceAccounts).toHaveLength(1);
    expect(result.serviceAccounts[0]).not.toHaveProperty("secretHash");
    expect(mocks.serviceAccountFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { environmentId: "env_123" },
        orderBy: { createdAt: "desc" },
      }),
    );
  });

  it("revokes an account within the selected environment", async () => {
    const result = await revokeServiceAccount({
      ...baseInput,
      serviceAccountId: "svc_123",
    });

    expect(result).toEqual({ success: true });
    expect(mocks.serviceAccountUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "svc_123",
          environmentId: "env_123",
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
      }),
    );
  });

  it("does not revoke an already revoked account", async () => {
    mocks.serviceAccountFindFirst.mockResolvedValue({
      id: "svc_123",
      revokedAt: new Date(),
    });

    await expect(
      revokeServiceAccount({
        ...baseInput,
        serviceAccountId: "svc_123",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.serviceAccountUpdateMany).not.toHaveBeenCalled();
  });

  it("rotates the secret and stores only its hash", async () => {
    mocks.serviceAccountFindFirst
      .mockResolvedValueOnce({ id: "svc_123", revokedAt: null })
      .mockResolvedValueOnce({
        ...account,
        secretHash: "new_hash",
      });

    const result = await rotateServiceAccountSecret({
      ...baseInput,
      serviceAccountId: "svc_123",
    });

    expect(result.clientSecret).toMatch(
      /^af_svc_secret_[A-Za-z0-9_-]{40,100}$/,
    );
    expect(result.clientSecret).not.toBe(validSecret);

    const updateCall = mocks.serviceAccountUpdateMany.mock.calls[0][0];

    expect(updateCall.data.secretHash).toBe(
      secretHash(result.clientSecret),
    );
    expect(updateCall.data.secretHash).not.toBe(result.clientSecret);
    expect(updateCall.data.secretPrefix).toBe(
      result.clientSecret.slice(0, 24),
    );
  });

  it("rejects authentication with malformed credentials", async () => {
    await expect(
      authenticateServiceAccount({
        clientId: "invalid",
        clientSecret: "invalid",
      }),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });

    expect(mocks.serviceAccountFindUnique).not.toHaveBeenCalled();
  });

  it("authenticates a valid service account and updates last-used time", async () => {
    const result = await authenticateServiceAccount({
      clientId: validClientId,
      clientSecret: validSecret,
    });

    expect(result).toMatchObject({
      serviceAccountId: "svc_123",
      environmentId: "env_123",
      clientId: validClientId,
      scopes: ["profile:read"],
      expiresAt: null,
    });

    expect(mocks.serviceAccountUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "svc_123",
          environmentId: "env_123",
          clientId: validClientId,
          secretHash: secretHash(validSecret),
          revokedAt: null,
        }),
        data: { lastUsedAt: expect.any(Date) },
      }),
    );
  });

  it("rejects an incorrect secret", async () => {
    await expect(
      authenticateServiceAccount({
        clientId: validClientId,
        clientSecret: validSecret.slice(0, -1) + (validSecret.endsWith("A") ? "B" : "A"),
      }),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });

    expect(mocks.serviceAccountUpdateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["revoked", { revokedAt: new Date() }],
    ["expired", { expiresAt: new Date("2020-01-01T00:00:00.000Z") }],
  ])("rejects an account that is %s", async (_label, changes) => {
    mocks.serviceAccountFindUnique.mockResolvedValue({
      ...account,
      ...changes,
    });

    await expect(
      authenticateServiceAccount({
        clientId: validClientId,
        clientSecret: validSecret,
      }),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });

    expect(mocks.serviceAccountUpdateMany).not.toHaveBeenCalled();
  });

  it("rejects authentication if the conditional update detects a race", async () => {
    mocks.serviceAccountUpdateMany.mockResolvedValue({ count: 0 });

    await expect(
      authenticateServiceAccount({
        clientId: validClientId,
        clientSecret: validSecret,
      }),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  });

  it("rejects accounts with invalid configured scopes", async () => {
    mocks.serviceAccountFindUnique.mockResolvedValue({
      ...account,
      scopes: ["admin:all"],
    });

    await expect(
      authenticateServiceAccount({
        clientId: validClientId,
        clientSecret: validSecret,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.serviceAccountUpdateMany).not.toHaveBeenCalled();
  });
});
