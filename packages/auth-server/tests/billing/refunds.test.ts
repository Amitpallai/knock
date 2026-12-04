import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  workspaceFindFirst: vi.fn(),
  paymentFindFirst: vi.fn(),
  refundFindUnique: vi.fn(),
  refundFindMany: vi.fn(),
  refundCreate: vi.fn(),
  refundUpdate: vi.fn(),
  refundUpdateMany: vi.fn(),
  queryRaw: vi.fn(),
  transaction: vi.fn(),
  providerFetch: vi.fn(),
}));

const tx = {
  workspace: {
    findFirst: mocks.workspaceFindFirst,
  },
  billingPayment: {
    findFirst: mocks.paymentFindFirst,
  },
  billingRefund: {
    findUnique: mocks.refundFindUnique,
    findMany: mocks.refundFindMany,
    create: mocks.refundCreate,
    update: mocks.refundUpdate,
    updateMany: mocks.refundUpdateMany,
  },
  $queryRaw: mocks.queryRaw,
};

vi.mock("database", () => ({
  prisma: {
    $transaction: mocks.transaction,
    billingPayment: {
      findFirst: mocks.paymentFindFirst,
    },
    billingRefund: {
      findUnique: mocks.refundFindUnique,
      updateMany: mocks.refundUpdateMany,
    },
  },
}));

import { createWorkspaceRefund } from "../../src/billing/refunds";
import type { prisma } from "database";

const input = {
  userId: "user_123",
  workspaceId: "workspace_123",
  paymentId: "payment_123",
  amountPaise: 25000,
  idempotencyKey: "refund_key_123",
};

const payment = {
  id: input.paymentId,
  workspaceId: input.workspaceId,
  razorpayPaymentId: "pay_provider_123",
  amountPaise: 100000,
  amountRefundedPaise: 0,
  currency: "INR",
  status: "CAPTURED",
};

const createdRefund = {
  id: "refund_local_123",
  amountPaise: input.amountPaise,
  currency: "INR",
  requestState: "SUBMITTING",
  status: "PENDING",
  razorpayRefundId: null,
  providerIdempotencyKey: "provider_key_123",
};

function createDependencies() {
  const db = {
    $transaction: mocks.transaction,
    billingPayment: {
      findFirst: mocks.paymentFindFirst,
    },
    billingRefund: {
      findUnique: mocks.refundFindUnique,
      updateMany: mocks.refundUpdateMany,
    },
  };

  return {
    db: db as unknown as typeof prisma,
    fetcher: mocks.providerFetch as unknown as typeof fetch,
    getCredentials: () => ({
      keyId: "test_key_id",
      keySecret: "test_key_secret",
    }),
  };
}

function providerResponse(
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("createWorkspaceRefund", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mocks.transaction.mockImplementation(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    );

    mocks.workspaceFindFirst.mockResolvedValue({
      members: [{ role: "OWNER" }],
    });

    mocks.paymentFindFirst.mockResolvedValue(payment);
    mocks.refundFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValue({
        id: createdRefund.id,
        amountPaise: createdRefund.amountPaise,
        currency: createdRefund.currency,
        requestState: "ACCEPTED",
        status: "PENDING",
        razorpayRefundId: "rfnd_provider_123",
      });

    mocks.refundFindMany.mockResolvedValue([]);
    mocks.refundCreate.mockResolvedValue(createdRefund);
    mocks.refundUpdate.mockResolvedValue({
      ...createdRefund,
      requestState: "SUBMITTING",
    });
    mocks.refundUpdateMany.mockResolvedValue({ count: 1 });
    mocks.queryRaw.mockResolvedValue([]);

    mocks.providerFetch.mockResolvedValue(
      providerResponse({ id: "rfnd_provider_123" }),
    );
  });

  it("rejects invalid idempotency keys before opening a transaction", async () => {
    const dependencies = createDependencies();

    await expect(
      createWorkspaceRefund(
        { ...input, idempotencyKey: "short" },
        dependencies,
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("denies workspace members without billing permission", async () => {
    const dependencies = createDependencies();

    mocks.workspaceFindFirst.mockResolvedValue({
      members: [{ role: "VIEWER" }],
    });

    await expect(
      createWorkspaceRefund(input, dependencies),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.paymentFindFirst).not.toHaveBeenCalled();
    expect(mocks.providerFetch).not.toHaveBeenCalled();
  });

  it("rejects a refund that exceeds the remaining refundable balance", async () => {
    const dependencies = createDependencies();

    mocks.refundFindMany.mockResolvedValue([
      { amountPaise: 90000 },
    ]);

    await expect(
      createWorkspaceRefund(
        { ...input, amountPaise: 20000 },
        dependencies,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(mocks.refundCreate).not.toHaveBeenCalled();
    expect(mocks.providerFetch).not.toHaveBeenCalled();
  });

  it("submits a refund with provider idempotency and local reservation notes", async () => {
    const dependencies = createDependencies();

    const result = await createWorkspaceRefund(input, dependencies);

    expect(mocks.refundCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: input.workspaceId,
          paymentId: input.paymentId,
          clientIdempotencyKey: input.idempotencyKey,
          requestState: "SUBMITTING",
          status: "PENDING",
        }),
      }),
    );

    expect(mocks.providerFetch).toHaveBeenCalledTimes(1);

    const [url, options] = mocks.providerFetch.mock.calls[0];

    expect(url).toBe(
      "https://api.razorpay.com/v1/payments/pay_provider_123/refund",
    );
    expect(options.method).toBe("POST");
    expect(options.headers["X-Refund-Idempotency"]).toBe(
      "provider_key_123",
    );
    expect(JSON.parse(options.body)).toEqual({
      amount: input.amountPaise,
      notes: {
        knock_refund_id: createdRefund.id,
      },
    });

    expect(mocks.queryRaw).toHaveBeenCalled();
    expect(result.refund.requestState).toBe("ACCEPTED");
    expect(result.refund.providerRefundId).toBe("rfnd_provider_123");
  });

  it("preserves an ambiguous refund after a provider network failure", async () => {
    const dependencies = createDependencies();

    mocks.providerFetch.mockRejectedValue(
      new Error("simulated network timeout"),
    );

    const result = await createWorkspaceRefund(input, dependencies);

    expect(result.refund.requestState).toBe("UNKNOWN");
    expect(result.refund.status).toBe("PENDING");
    expect(mocks.refundUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: createdRefund.id,
          requestState: "SUBMITTING",
        },
        data: { requestState: "UNKNOWN" },
      }),
    );
  });

  it("reuses the existing provider idempotency key when recovering an UNKNOWN reservation", async () => {
    const dependencies = createDependencies();

    mocks.refundFindUnique
      .mockReset()
      .mockResolvedValueOnce({
        ...createdRefund,
        requestState: "UNKNOWN",
        requestFingerprint: "placeholder",
        updatedAt: new Date(Date.now() - 180000),
      })
      .mockResolvedValue({
        id: createdRefund.id,
        amountPaise: createdRefund.amountPaise,
        currency: createdRefund.currency,
        requestState: "ACCEPTED",
        status: "PENDING",
        razorpayRefundId: "rfnd_provider_123",
      });

    // The fingerprint must match the service's canonical SHA-256 value.
    const { createHash } = await import("node:crypto");
    const requestFingerprint = createHash("sha256")
      .update(JSON.stringify([
        input.workspaceId,
        input.paymentId,
        input.amountPaise,
        "INR",
      ]))
      .digest("hex");

    mocks.refundFindUnique.mockReset();
    mocks.refundFindUnique
      .mockResolvedValueOnce({
        ...createdRefund,
        requestState: "UNKNOWN",
        requestFingerprint,
        updatedAt: new Date(Date.now() - 180000),
      })
      .mockResolvedValue({
        id: createdRefund.id,
        amountPaise: createdRefund.amountPaise,
        currency: createdRefund.currency,
        requestState: "ACCEPTED",
        status: "PENDING",
        razorpayRefundId: "rfnd_provider_123",
      });

    await createWorkspaceRefund(input, dependencies);

    expect(mocks.refundUpdate).toHaveBeenCalledWith({
      where: { id: createdRefund.id },
      data: { requestState: "SUBMITTING" },
    });

    const [, options] = mocks.providerFetch.mock.calls[0];

    expect(options.headers["X-Refund-Idempotency"]).toBe(
      "provider_key_123",
    );
    expect(mocks.refundCreate).not.toHaveBeenCalled();
  });
  it("keeps an ambiguous provider server error UNKNOWN for safe recovery", async () => {
    const dependencies = createDependencies();

    mocks.providerFetch.mockResolvedValue(
      providerResponse({ error: { code: "SERVER_ERROR" } }, 503),
    );

    const result = await createWorkspaceRefund(input, dependencies);

    expect(result.refund.requestState).toBe("UNKNOWN");
    expect(result.refund.status).toBe("PENDING");
    expect(mocks.refundUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: createdRefund.id,
          requestState: "SUBMITTING",
        },
        data: { requestState: "UNKNOWN" },
      }),
    );
  });

  it("marks a recognized definite provider rejection as FAILED", async () => {
    const dependencies = createDependencies();

    mocks.providerFetch.mockResolvedValue(
      providerResponse({ error: { code: "BAD_REQUEST_ERROR" } }, 422),
    );

    await expect(
      createWorkspaceRefund(input, dependencies),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    expect(mocks.refundUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: createdRefund.id,
          requestState: "SUBMITTING",
        },
        data: {
          requestState: "FAILED",
          status: "FAILED",
        },
      }),
    );
  });

  it("persists the provider creation timestamp on acceptance", async () => {
    const dependencies = createDependencies();
    const createdAtSeconds = 1_800_000_000;
    const expectedDate = new Date(createdAtSeconds * 1000);

    mocks.providerFetch.mockResolvedValue(
      providerResponse({
        id: "rfnd_provider_123",
        created_at: createdAtSeconds,
      }),
    );

    const result = await createWorkspaceRefund(input, dependencies);

    expect(result.refund.requestState).toBe("ACCEPTED");
    expect(mocks.refundUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: createdRefund.id,
          requestState: {
            in: ["SUBMITTING", "UNKNOWN", "RESERVED"],
          },
        },
        data: expect.objectContaining({
          razorpayRefundId: "rfnd_provider_123",
          requestState: "ACCEPTED",
          providerCreatedAt: expectedDate,
        }),
      }),
    );
  });
});