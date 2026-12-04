import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getRedisClient: vi.fn(),
  processWebhookDeliveries: vi.fn(),
  redis: {
    status: "ready",
    connect: vi.fn(),
    set: vi.fn(),
    eval: vi.fn(),
  },
}));

vi.mock("../../src/redis/client", () => ({
  getRedisClient: mocks.getRedisClient,
}));

vi.mock("../../src/webhooks/delivery", () => ({
  processWebhookDeliveries: mocks.processWebhookDeliveries,
}));

import { runWebhookDeliveryWorker } from "../../src/webhooks/worker";

const emptyBatch = {
  claimed: 0,
  delivered: 0,
  retried: 0,
  failed: 0,
  skipped: 0,
};

describe("webhook delivery worker", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    mocks.redis.status = "ready";
    mocks.redis.connect.mockResolvedValue(undefined);
    mocks.redis.set.mockResolvedValue("OK");
    mocks.redis.eval.mockResolvedValue(1);
    mocks.getRedisClient.mockReturnValue(mocks.redis);
    mocks.processWebhookDeliveries.mockResolvedValue(emptyBatch);
  });

  it("holds the distributed lock while running and releases it on shutdown", async () => {
    const controller = new AbortController();
    mocks.processWebhookDeliveries.mockImplementation(async () => {
      controller.abort();
      return emptyBatch;
    });

    await runWebhookDeliveryWorker(controller.signal);

    expect(mocks.redis.set).toHaveBeenCalledWith(
      "knock:webhooks:delivery-worker",
      expect.any(String),
      "PX",
      30_000,
      "NX",
    );
    expect(mocks.redis.eval).toHaveBeenCalledOnce();
    expect(mocks.redis.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("DEL"'),
      1,
      "knock:webhooks:delivery-worker",
      expect.any(String),
    );
  });

  it("connects a lazy Redis client before acquiring the lock", async () => {
    const controller = new AbortController();
    mocks.redis.status = "wait";
    mocks.processWebhookDeliveries.mockImplementation(async () => {
      controller.abort();
      return emptyBatch;
    });

    await runWebhookDeliveryWorker(controller.signal);

    expect(mocks.redis.connect).toHaveBeenCalledOnce();
    expect(mocks.redis.set).toHaveBeenCalledOnce();
  });

  it("waits for another worker's lease before processing deliveries", async () => {
    vi.useFakeTimers();

    const controller = new AbortController();
    let markBatchStarted!: () => void;
    const batchStarted = new Promise<void>((resolve) => {
      markBatchStarted = resolve;
    });
    mocks.redis.set.mockResolvedValueOnce(null).mockResolvedValue("OK");
    mocks.processWebhookDeliveries.mockImplementation(async () => {
      controller.abort();
      markBatchStarted();
      return emptyBatch;
    });

    const worker = runWebhookDeliveryWorker(controller.signal);
    await vi.advanceTimersByTimeAsync(1_000);
    await batchStarted;
    await worker;

    expect(mocks.redis.set).toHaveBeenCalledTimes(2);
    expect(mocks.processWebhookDeliveries).toHaveBeenCalledOnce();
  });

  it("renews the lock heartbeat while a delivery batch is running", async () => {
    vi.useFakeTimers();

    const controller = new AbortController();
    let finishBatch!: (result: typeof emptyBatch) => void;
    let markBatchStarted!: () => void;
    const batchStarted = new Promise<void>((resolve) => {
      markBatchStarted = resolve;
    });
    mocks.processWebhookDeliveries.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishBatch = resolve;
          markBatchStarted();
        }),
    );

    const worker = runWebhookDeliveryWorker(controller.signal);
    await batchStarted;
    await vi.advanceTimersByTimeAsync(10_000);

    expect(mocks.redis.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("PEXPIRE"'),
      1,
      "knock:webhooks:delivery-worker",
      expect.any(String),
      "30000",
    );

    controller.abort();
    finishBatch(emptyBatch);
    await worker;
  });

  it("stops and releases the lock if its heartbeat is lost", async () => {
    vi.useFakeTimers();

    const controller = new AbortController();
    let finishBatch!: (result: typeof emptyBatch) => void;
    let markBatchStarted!: () => void;
    const batchStarted = new Promise<void>((resolve) => {
      markBatchStarted = resolve;
    });
    mocks.processWebhookDeliveries.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishBatch = resolve;
          markBatchStarted();
        }),
    );
    mocks.redis.eval.mockResolvedValue(0);

    const worker = runWebhookDeliveryWorker(controller.signal);
    await batchStarted;
    await vi.advanceTimersByTimeAsync(10_000);
    finishBatch(emptyBatch);

    await expect(worker).rejects.toThrow("Webhook worker lost its Redis lock.");
    expect(mocks.redis.eval).toHaveBeenCalledTimes(2);
    expect(mocks.redis.eval).toHaveBeenLastCalledWith(
      expect.stringContaining('redis.call("DEL"'),
      1,
      "knock:webhooks:delivery-worker",
      expect.any(String),
    );
  });
});
