import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  endpointFindMany: vi.fn(),
  eventCreateMany: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    webhookEndpoint: {
      findMany: mocks.endpointFindMany,
    },
    webhookEvent: {
      createMany: mocks.eventCreateMany,
    },
  },
}));

import {
  enqueueWebhookEvent,
  WebhookQueueError,
} from "../../src/webhooks/queue";

describe("webhook event queue", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.endpointFindMany.mockResolvedValue([
      { id: "endpoint_1" },
      { id: "endpoint_2" },
    ]);

    mocks.eventCreateMany.mockImplementation(async ({ data }) => ({
      count: data.length,
    }));
  });

  it("fans out an event to enabled endpoints with encrypted secrets", async () => {
    const result = await enqueueWebhookEvent({
      environmentId: "env_123",
      eventType: "user.created",
      payload: { userId: "user_123" },
    });

    expect(result).toEqual({ queued: 2 });

    expect(mocks.endpointFindMany).toHaveBeenCalledWith({
      where: {
        environmentId: "env_123",
        enabled: true,
        secretEncrypted: { not: null },
      },
      select: { id: true },
    });

    expect(mocks.eventCreateMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          endpointId: "endpoint_1",
          eventType: "user.created",
          status: "PENDING",
          attempts: 0,
          payload: { userId: "user_123" },
        }),
        expect.objectContaining({
          endpointId: "endpoint_2",
          eventType: "user.created",
          status: "PENDING",
          attempts: 0,
          payload: { userId: "user_123" },
        }),
      ]),
    });
  });

  it("returns zero without inserting when no eligible endpoints exist", async () => {
    mocks.endpointFindMany.mockResolvedValue([]);

    await expect(
      enqueueWebhookEvent({
        environmentId: "env_123",
        eventType: "user.created",
        payload: { userId: "user_123" },
      }),
    ).resolves.toEqual({ queued: 0 });

    expect(mocks.eventCreateMany).not.toHaveBeenCalled();
  });

  it("rejects invalid event types before querying endpoints", async () => {
    await expect(
      enqueueWebhookEvent({
        environmentId: "env_123",
        eventType: "User Created",
        payload: { userId: "user_123" },
      }),
    ).rejects.toBeInstanceOf(WebhookQueueError);

    expect(mocks.endpointFindMany).not.toHaveBeenCalled();
  });

  it("rejects non-object and non-JSON payloads", async () => {
    await expect(
      enqueueWebhookEvent({
        environmentId: "env_123",
        eventType: "user.created",
        payload: ["not", "an", "object"],
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    const circular: Record<string, unknown> = {};
    circular.self = circular;

    await expect(
      enqueueWebhookEvent({
        environmentId: "env_123",
        eventType: "user.created",
        payload: circular,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.endpointFindMany).not.toHaveBeenCalled();
  });

  it("rejects payloads larger than 256 KB", async () => {
    await expect(
      enqueueWebhookEvent({
        environmentId: "env_123",
        eventType: "user.created",
        payload: { data: "x".repeat(256 * 1024) },
      }),
    ).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });

    expect(mocks.endpointFindMany).not.toHaveBeenCalled();
  });

  it("rejects invalid environment IDs", async () => {
    await expect(
      enqueueWebhookEvent({
        environmentId: " ",
        eventType: "user.created",
        payload: { userId: "user_123" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.endpointFindMany).not.toHaveBeenCalled();
  });
});
