import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  updateMany: vi.fn(),
  findUnique: vi.fn(),
  deleteMany: vi.fn(),
  deliveryAttemptAggregate: vi.fn(),
  deliveryAttemptCreate: vi.fn(),
  dnsLookup: vi.fn(),
  httpRequest: vi.fn(),
  httpsRequest: vi.fn(),
  responseStatus: 204,
  lastRequestOptions: undefined as unknown,
}));

vi.mock("database", () => ({
  prisma: {
    webhookEvent: {
      findMany: mocks.findMany,
      updateMany: mocks.updateMany,
      findUnique: mocks.findUnique,
      deleteMany: mocks.deleteMany,
    },
    webhookDeliveryAttempt: {
      aggregate: mocks.deliveryAttemptAggregate,
      create: mocks.deliveryAttemptCreate,
    },
  },
}));

vi.mock("node:dns/promises", () => ({
  lookup: mocks.dnsLookup,
}));

vi.mock("node:http", () => ({
  request: mocks.httpRequest,
}));

vi.mock("node:https", () => ({
  request: mocks.httpsRequest,
}));

vi.mock("../../src/webhooks/security", () => ({
  decryptWebhookSecret: vi.fn(() => "test-webhook-secret"),
  signWebhookPayload: vi.fn(() => "v1=test-signature"),
  validateWebhookUrl: vi.fn((url: string) => url),
}));

import { processWebhookDeliveries } from "../../src/webhooks/delivery";

function makeEvent() {
  return {
    id: "evt_test_123",
    eventType: "user.created",
    payload: { userId: "user_123" },
    createdAt: new Date("2026-11-20T12:00:00.000Z"),
    attempts: 1,
    endpoint: {
      url: "https://hooks.example.com/events",
      secretEncrypted: "encrypted-test-secret",
      enabled: true,
    },
  };
}

function mockSuccessfulHttpRequest() {
  const request = new EventEmitter() as EventEmitter & {
    end: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  };

  request.end = vi.fn();
  request.destroy = vi.fn((error?: Error) => {
    if (error) request.emit("error", error);
  });

  const implementation = (options: unknown, callback: (response: unknown) => void) => {
    mocks.lastRequestOptions = options;

    const response = new EventEmitter() as EventEmitter & {
      statusCode: number;
      headers: Record<string, string | string[] | undefined>;
    };

    response.statusCode = mocks.responseStatus;
    response.headers = {};
    callback(response);
    response.emit("end");

    return request;
  };

  mocks.httpRequest.mockImplementation(implementation);
  mocks.httpsRequest.mockImplementation(implementation);

  return request;
}

describe("webhook delivery worker", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.responseStatus = 204;
    mocks.lastRequestOptions = undefined;

    mocks.findMany.mockResolvedValue([
      {
        id: "evt_test_123",
        status: "PENDING",
        processingStartedAt: null,
      },
    ]);

    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.findUnique.mockResolvedValue(makeEvent());
    mocks.deleteMany.mockResolvedValue({ count: 0 });
    mocks.deliveryAttemptAggregate.mockResolvedValue({
      _max: { attemptNumber: 0 },
    });
    mocks.deliveryAttemptCreate.mockResolvedValue({ id: "attempt_1" });

    mocks.dnsLookup.mockResolvedValue([
      { address: "8.8.8.8", family: 4 },
    ]);

    mockSuccessfulHttpRequest();
  });

  it("delivers an event using a pinned public DNS address", async () => {
    const result = await processWebhookDeliveries();

    expect(result).toEqual({
      claimed: 1,
      delivered: 1,
      retried: 0,
      failed: 0,
      skipped: 0,
    });

    expect(mocks.dnsLookup).toHaveBeenCalledWith(
      "hooks.example.com",
      { all: true, verbatim: true },
    );

    expect(mocks.httpsRequest).toHaveBeenCalledOnce();
    expect(mocks.httpRequest).not.toHaveBeenCalled();
    expect(mocks.deliveryAttemptCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventId: "evt_test_123",
          attemptNumber: 1,
          responseStatus: 204,
        }),
      }),
    );

    const options = mocks.lastRequestOptions as {
      hostname: string;
      servername?: string;
      lookup: (
        hostname: string,
        options: unknown,
        callback: (
          error: NodeJS.ErrnoException | null,
          address: string,
          family: number,
        ) => void,
      ) => void;
    };

    expect(options.hostname).toBe("hooks.example.com");
    expect(options.servername).toBe("hooks.example.com");

    const lookupResult = await new Promise<{
      error: NodeJS.ErrnoException | null;
      address: string;
      family: number;
    }>((resolve) => {
      options.lookup("hooks.example.com", {}, (error, address, family) => {
        resolve({ error, address, family });
      });
    });

    expect(lookupResult).toEqual({
      error: null,
      address: "8.8.8.8",
      family: 4,
    });

    expect(mocks.updateMany).toHaveBeenCalledTimes(2);
    expect(mocks.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: "evt_test_123", status: "PROCESSING" },
        data: expect.objectContaining({
          status: "DELIVERED",
          responseStatus: 204,
          processingStartedAt: null,
          lastError: null,
        }),
      }),
    );
  });

  it("rejects a DNS response containing even one private address", async () => {
    mocks.dnsLookup.mockResolvedValue([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);

    const result = await processWebhookDeliveries();

    expect(result).toEqual({
      claimed: 1,
      delivered: 0,
      retried: 1,
      failed: 0,
      skipped: 0,
    });

    expect(mocks.httpRequest).not.toHaveBeenCalled();
    expect(mocks.httpsRequest).not.toHaveBeenCalled();

    expect(mocks.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: "evt_test_123", status: "PROCESSING" },
        data: expect.objectContaining({
          status: "PENDING",
          processingStartedAt: null,
          lastError: expect.stringContaining("non-public address"),
        }),
      }),
    );
  });

  it("retries an HTTP 503 response", async () => {
    mocks.responseStatus = 503;
    mockSuccessfulHttpRequest();

    const result = await processWebhookDeliveries();

    expect(result.retried).toBe(1);
    expect(result.delivered).toBe(0);

    expect(mocks.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PENDING",
          responseStatus: 503,
          processingStartedAt: null,
          lastError: "Webhook endpoint returned HTTP 503.",
          nextAttemptAt: expect.any(Date),
        }),
      }),
    );
  });

  it("marks a permanent HTTP 400 response as failed", async () => {
    mocks.responseStatus = 400;
    mockSuccessfulHttpRequest();

    const result = await processWebhookDeliveries();

    expect(result.failed).toBe(1);
    expect(result.retried).toBe(0);

    expect(mocks.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          responseStatus: 400,
          processingStartedAt: null,
          nextAttemptAt: null,
        }),
      }),
    );
  });

  it("does not process an event when another worker wins the claim", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    const result = await processWebhookDeliveries();

    expect(result).toEqual({
      claimed: 0,
      delivered: 0,
      retried: 0,
      failed: 0,
      skipped: 0,
    });

    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.httpRequest).not.toHaveBeenCalled();
  });

  it("skips an event that disappears after it was claimed", async () => {
    mocks.findUnique.mockResolvedValue(null);

    const result = await processWebhookDeliveries();

    expect(result).toEqual({
      claimed: 1,
      delivered: 0,
      retried: 0,
      failed: 0,
      skipped: 1,
    });

    expect(mocks.httpRequest).not.toHaveBeenCalled();
  });

  it("rejects disabled endpoints without sending an HTTP request", async () => {
    mocks.findUnique.mockResolvedValue({
      ...makeEvent(),
      endpoint: {
        ...makeEvent().endpoint,
        enabled: false,
      },
    });

    const result = await processWebhookDeliveries();

    expect(result).toEqual({
      claimed: 1,
      delivered: 0,
      retried: 0,
      failed: 1,
      skipped: 0,
    });
    expect(mocks.httpRequest).not.toHaveBeenCalled();
    expect(mocks.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          nextAttemptAt: null,
          lastError: expect.stringContaining("disabled"),
        }),
      }),
    );
  });
  it("permanently fails an endpoint without an encrypted secret", async () => {
    mocks.findUnique.mockResolvedValue({
      ...makeEvent(),
      endpoint: {
        ...makeEvent().endpoint,
        secretEncrypted: null,
      },
    });

    const result = await processWebhookDeliveries();

    expect(result).toEqual({
      claimed: 1,
      delivered: 0,
      retried: 0,
      failed: 1,
      skipped: 0,
    });
    expect(mocks.httpRequest).not.toHaveBeenCalled();
    expect(mocks.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          nextAttemptAt: null,
          lastError: expect.stringContaining("encrypted secret"),
        }),
      }),
    );
  });
});
