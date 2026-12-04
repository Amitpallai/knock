import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    webhookEvent: {
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    auditLog: { create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(),
    environment: { findFirst: vi.fn() },
    webhookEndpoint: { findFirst: vi.fn() },
    webhookEvent: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      count: vi.fn(),
    },
    webhookDeliveryAttempt: { aggregate: vi.fn() },
  };

  return { prisma, tx, jsonNull: { kind: "JsonNull" } };
});

vi.mock("database", () => ({
  prisma: mocks.prisma,
  Prisma: { JsonNull: mocks.jsonNull },
}));

vi.mock("../../src/workspaces/permissions", () => ({
  hasWorkspacePermission: vi.fn(() => true),
}));

import {
  listWebhookDeliveries,
  replayWebhookDelivery,
  retryFailedWebhookDelivery,
} from "../../src/webhooks/delivery-operations";

function configureAccess() {
  mocks.prisma.environment.findFirst.mockResolvedValue({
    id: "env_123",
    application: {
      workspace: { members: [{ role: "OWNER" }] },
    },
  });
  mocks.prisma.webhookEndpoint.findFirst.mockResolvedValue({
    id: "endpoint_123",
    environmentId: "env_123",
    url: "https://hooks.example.com",
    enabled: true,
  });
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

describe("webhook delivery operations", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    configureAccess();
    mocks.prisma.webhookEvent.findMany.mockResolvedValue([]);
    mocks.prisma.webhookEvent.count.mockResolvedValue(0);
    mocks.prisma.webhookEvent.findFirst.mockResolvedValue({
      id: "event_123",
      eventType: "user.created",
      payload: null,
      status: "FAILED",
    });
    mocks.tx.webhookEvent.updateMany.mockResolvedValue({ count: 1 });
    mocks.tx.webhookEvent.create.mockResolvedValue({
      id: "event_replay",
      status: "PENDING",
      createdAt: new Date(),
      replayOfId: "event_123",
    });
  });

  it("scopes delivery history to the endpoint and applies bounded pagination", async () => {
    await listWebhookDeliveries({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "endpoint_123",
      page: 2,
      pageSize: 10,
      status: "FAILED",
      eventType: "user.created",
    });

    expect(mocks.prisma.webhookEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          endpointId: "endpoint_123",
          status: "FAILED",
          eventType: "user.created",
        },
        skip: 10,
        take: 10,
      }),
    );
  });

  it("rejects invalid pagination before querying delivery history", async () => {
    await expect(
      listWebhookDeliveries({
        userId: "user_123",
        environmentId: "env_123",
        endpointId: "endpoint_123",
        page: 0,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.prisma.webhookEvent.findMany).not.toHaveBeenCalled();
  });

  it("audits manual retries and resets a failed event for delivery", async () => {
    const result = await retryFailedWebhookDelivery({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "endpoint_123",
      eventId: "event_123",
    });

    expect(result).toEqual({ id: "event_123", queued: true });
    expect(mocks.tx.webhookEvent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "event_123",
          endpointId: "endpoint_123",
          status: "FAILED",
        },
        data: expect.objectContaining({
          status: "PENDING",
          attempts: 0,
          lastError: null,
        }),
      }),
    );
    expect(mocks.tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "webhook.delivery.retried",
          resourceId: "event_123",
        }),
      }),
    );
  });

  it("replays a failed event while preserving JSON null payloads", async () => {
    await replayWebhookDelivery({
      userId: "user_123",
      environmentId: "env_123",
      endpointId: "endpoint_123",
      eventId: "event_123",
    });

    expect(mocks.tx.webhookEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          endpointId: "endpoint_123",
          replayOfId: "event_123",
          payload: mocks.jsonNull,
        }),
      }),
    );
    expect(mocks.tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "webhook.delivery.replayed",
        }),
      }),
    );
  });
});
