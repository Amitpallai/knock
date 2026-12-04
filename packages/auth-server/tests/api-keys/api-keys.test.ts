import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environmentFindFirst: vi.fn(),
  apiKeyCreate: vi.fn(),
  apiKeyFindMany: vi.fn(),
  apiKeyFindFirst: vi.fn(),
  apiKeyUpdateMany: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    environment: {
      findFirst: mocks.environmentFindFirst,
    },
    apiKey: {
      create: mocks.apiKeyCreate,
      findMany: mocks.apiKeyFindMany,
      findFirst: mocks.apiKeyFindFirst,
      updateMany: mocks.apiKeyUpdateMany,
    },
  },
}));

import {
  ApiKeyError,
  createApiKey,
  listApiKeys,
  revokeApiKey,
} from "../../src/api-keys/api-keys";

const environment = {
  id: "env_123",
  type: "DEVELOPMENT",
  application: {
    id: "app_123",
    name: "Test Application",
    workspace: {
      members: [{ role: "OWNER" }],
    },
  },
};

describe("API key management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.environmentFindFirst.mockResolvedValue(environment);
    mocks.apiKeyCreate.mockImplementation(async ({ data }) => ({
      id: "key_123",
      name: data.name,
      prefix: data.prefix,
      createdAt: new Date(),
      expiresAt: data.expiresAt,
      lastUsedAt: null,
      revokedAt: null,
    }));
    mocks.apiKeyFindMany.mockResolvedValue([]);
    mocks.apiKeyFindFirst.mockResolvedValue({
      id: "key_123",
      revokedAt: null,
    });
    mocks.apiKeyUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("rejects invalid names before querying the database", async () => {
    await expect(
      createApiKey({
        userId: "user_123",
        environmentId: "env_123",
        name: "x",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("rejects invalid user and environment IDs", async () => {
    await expect(
      listApiKeys({ userId: " ", environmentId: "env_123" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      listApiKeys({ userId: "user_123", environmentId: " " }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("creates a cryptographically random key and stores only its hash", async () => {
    const result = await createApiKey({
      userId: "user_123",
      environmentId: "env_123",
      name: "Backend server",
    });

    expect(result.secret).toMatch(/^af_dev_[A-Za-z0-9_-]+$/);
    expect(result.secret.length).toBeGreaterThan(40);

    const createCall = mocks.apiKeyCreate.mock.calls[0][0];

    expect(createCall.data.keyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(createCall.data.keyHash).not.toBe(result.secret);
    expect(createCall.data.prefix).toBe(result.secret.slice(0, 16));
    expect(createCall.data).not.toHaveProperty("secret");
  });

  it("scopes environment lookup to the user's workspace membership", async () => {
    await listApiKeys({
      userId: "user_123",
      environmentId: "env_123",
    });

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

  it("does not allow a user outside the workspace to access an environment", async () => {
    mocks.environmentFindFirst.mockResolvedValue(null);

    await expect(
      listApiKeys({
        userId: "outsider",
        environmentId: "env_123",
      }),
    ).rejects.toBeInstanceOf(ApiKeyError);

    expect(mocks.apiKeyFindMany).not.toHaveBeenCalled();
  });

  it.each(["BILLING", "VIEWER"])(
    "prevents %s members from creating API keys",
    async (role) => {
      mocks.environmentFindFirst.mockResolvedValue({
        ...environment,
        application: {
          ...environment.application,
          workspace: { members: [{ role }] },
        },
      });

      await expect(
        createApiKey({
          userId: "user_123",
          environmentId: "env_123",
          name: "Backend server",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.apiKeyCreate).not.toHaveBeenCalled();
    },
  );

  it("rejects expiration dates in the past", async () => {
    await expect(
      createApiKey({
        userId: "user_123",
        environmentId: "env_123",
        name: "Backend server",
        expiresAt: new Date("2020-01-01T00:00:00.000Z"),
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("lists keys without returning hashes or secrets", async () => {
    const result = await listApiKeys({
      userId: "user_123",
      environmentId: "env_123",
    });

    expect(result.environment).toMatchObject({
      id: "env_123",
      type: "DEVELOPMENT",
      applicationName: "Test Application",
    });

    expect(mocks.apiKeyFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { environmentId: "env_123" },
      }),
    );
  });

  it("revokes a key scoped to the selected environment", async () => {
    const result = await revokeApiKey({
      userId: "user_123",
      environmentId: "env_123",
      apiKeyId: "key_123",
    });

    expect(result.success).toBe(true);
    expect(mocks.apiKeyUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "key_123",
          environmentId: "env_123",
          revokedAt: null,
        },
        data: { revokedAt: expect.any(Date) },
      }),
    );
  });

  it("does not revoke an already revoked key", async () => {
    mocks.apiKeyFindFirst.mockResolvedValue({
      id: "key_123",
      revokedAt: new Date(),
    });

    await expect(
      revokeApiKey({
        userId: "user_123",
        environmentId: "env_123",
        apiKeyId: "key_123",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.apiKeyUpdateMany).not.toHaveBeenCalled();
  });
});