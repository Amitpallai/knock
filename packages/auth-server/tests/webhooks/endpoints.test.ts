import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environmentFindFirst: vi.fn(),
  endpointCreate: vi.fn(),
  endpointFindMany: vi.fn(),
  endpointFindFirst: vi.fn(),
  endpointUpdateMany: vi.fn(),
  endpointDeleteMany: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    environment: { findFirst: mocks.environmentFindFirst },
    webhookEndpoint: {
      create: mocks.endpointCreate,
      findMany: mocks.endpointFindMany,
      findFirst: mocks.endpointFindFirst,
      updateMany: mocks.endpointUpdateMany,
      deleteMany: mocks.endpointDeleteMany,
    },
  },
}));

import {
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  listWebhookEndpoints,
  rotateWebhookSecret,
  updateWebhookEndpoint,
  WebhookEndpointError,
} from "../../src/webhooks/endpoints";

const environment = {
  id: "env_123",
  application: {
    id: "app_123",
    name: "Test Application",
    workspace: { members: [{ role: "OWNER" }] },
  },
};

const endpoint = {
  id: "wh_123",
  environmentId: "env_123",
  url: "https://hooks.example.com/events",
  secretVersion: 1,
  enabled: true,
  lastTriggeredAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("webhook endpoint management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = "test";
    process.env.Knock_WEBHOOK_ENCRYPTION_KEY =
      Buffer.alloc(32, 9).toString("base64");

    mocks.environmentFindFirst.mockResolvedValue(environment);
    mocks.endpointCreate.mockImplementation(async ({ data, select }) => ({
      ...endpoint,
      ...Object.fromEntries(
        Object.keys(select).filter((key) => key in endpoint).map((key) => [key, endpoint[key as keyof typeof endpoint]]),
      ),
      environmentId: data.environmentId,
      url: data.url,
    }));
    mocks.endpointFindMany.mockResolvedValue([endpoint]);
    mocks.endpointFindFirst.mockResolvedValue(endpoint);
    mocks.endpointUpdateMany.mockResolvedValue({ count: 1 });
    mocks.endpointDeleteMany.mockResolvedValue({ count: 1 });
  });

  it("rejects invalid IDs before querying the database", async () => {
    await expect(
      listWebhookEndpoints({ userId: " ", environmentId: "env_123" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("scopes environment access to workspace membership", async () => {
    await listWebhookEndpoints({
      userId: "user_123",
      environmentId: "env_123",
    });

    expect(mocks.environmentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "env_123",
          application: {
            workspace: {
              members: { some: { userId: "user_123" } },
            },
          },
        },
      }),
    );
  });

  it("does not allow outsiders to list endpoints", async () => {
    mocks.environmentFindFirst.mockResolvedValue(null);

    await expect(
      listWebhookEndpoints({ userId: "outsider", environmentId: "env_123" }),
    ).rejects.toBeInstanceOf(WebhookEndpointError);

    expect(mocks.endpointFindMany).not.toHaveBeenCalled();
  });

  it.each(["BILLING", "VIEWER"])(
    "prevents %s members from managing endpoints",
    async (role) => {
      mocks.environmentFindFirst.mockResolvedValue({
        ...environment,
        application: {
          ...environment.application,
          workspace: { members: [{ role }] },
        },
      });

      await expect(
        createWebhookEndpoint({
          userId: "user_123",
          environmentId: "env_123",
          url: "https://hooks.example.com/events",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.endpointCreate).not.toHaveBeenCalled();
    },
  );

  it("creates a secret once and stores its hash and encrypted value", async () => {
    const result = await createWebhookEndpoint({
      userId: "user_123",
      environmentId: "env_123",
      url: "https://hooks.example.com/events",
    });

    expect(result.secret).toMatch(/^whsec_[A-Za-z0-9_-]+$/);

    const data = mocks.endpointCreate.mock.calls[0][0].data;
    expect(data.secretHash).toMatch(/^[a-f0-9]{64}$/);
    expect(data.secretEncrypted).toMatch(/^v1\./);
    expect(data.secretHash).not.toBe(result.secret);
    expect(data.secretEncrypted).not.toContain(result.secret);
    expect(data).not.toHaveProperty("secret");
  });

  it("rejects unsafe URLs before database access", async () => {
    await expect(
      createWebhookEndpoint({
        userId: "user_123",
        environmentId: "env_123",
        url: "https://127.0.0.1/hook",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("lists endpoint metadata without secret material", async () => {
    const result = await listWebhookEndpoints({
      userId: "user_123",
      environmentId: "env_123",
    });

    expect(result.endpoints).toEqual([endpoint]);

    const select = mocks.endpointFindMany.mock.calls[0][0].select;
    expect(select).not.toHaveProperty("secretHash");
    expect(select).not.toHaveProperty("secretEncrypted");
  });

  it("updates only the endpoint in the selected environment", async () => {
    await updateWebhookEndpoint({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "wh_123",
      enabled: false,
    });

    expect(mocks.endpointUpdateMany).toHaveBeenCalledWith({
      where: { id: "wh_123", environmentId: "env_123" },
      data: { enabled: false },
    });
  });

  it("rejects empty endpoint updates", async () => {
    await expect(
      updateWebhookEndpoint({
        userId: "user_123",
        environmentId: "env_123",
        endpointId: "wh_123",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("rotates the secret and increments its version", async () => {
    const result = await rotateWebhookSecret({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "wh_123",
    });

    expect(result.secret).toMatch(/^whsec_/);
    expect(mocks.endpointUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "wh_123", environmentId: "env_123" },
        data: expect.objectContaining({
          secretVersion: { increment: 1 },
          secretHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          secretEncrypted: expect.stringMatching(/^v1\./),
        }),
      }),
    );
  });

  it("does not rotate an endpoint outside the environment", async () => {
    mocks.endpointUpdateMany.mockResolvedValue({ count: 0 });

    await expect(
      rotateWebhookSecret({
        userId: "user_123",
        environmentId: "env_123",
        endpointId: "other_environment_endpoint",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("deletes only the endpoint in the selected environment", async () => {
    const result = await deleteWebhookEndpoint({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "wh_123",
    });

    expect(result.success).toBe(true);
    expect(mocks.endpointDeleteMany).toHaveBeenCalledWith({
      where: { id: "wh_123", environmentId: "env_123" },
    });
  });

  it("returns not found when deletion matches no endpoint", async () => {
    mocks.endpointDeleteMany.mockResolvedValue({ count: 0 });

    await expect(
      deleteWebhookEndpoint({
        userId: "user_123",
        environmentId: "env_123",
        endpointId: "missing",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});