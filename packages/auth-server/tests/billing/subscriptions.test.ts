import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  workspaceFindFirst: vi.fn(),
  billingPlanFindFirst: vi.fn(),
  subscriptionFindFirst: vi.fn(),
  subscriptionCreate: vi.fn(),
  subscriptionUpdate: vi.fn(),
  subscriptionUpdateMany: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    workspace: {
      findFirst: mocks.workspaceFindFirst,
    },
    billingPlan: {
      findFirst: mocks.billingPlanFindFirst,
    },
    billingSubscription: {
      findFirst: mocks.subscriptionFindFirst,
      create: mocks.subscriptionCreate,
      update: mocks.subscriptionUpdate,
      updateMany: mocks.subscriptionUpdateMany,
    },
  },
}));

import { createWorkspaceSubscription, cancelWorkspaceSubscription } from "../../src/billing/subscriptions";
import type { RazorpayClient } from "../../src/billing/providers/razorpay-security";
import type { prisma } from "database";

const input = {
  userId: "user_123",
  workspaceId: "workspace_123",
  planId: "plan_123",
};

const localSubscription = {
  id: "local_subscription_123",
  status: "CREATED",
};

const plan = {
  id: input.planId,
  name: "Starter",
  amountPaise: 49900,
  currency: "INR",
  interval: "MONTHLY",
  intervalCount: 1,
  totalBillingCycles: 12,
  razorpayPlanId: "plan_provider_123",
};

const providerPlan = {
  period: "monthly",
  interval: 1,
  item: {
    amount: 49900,
    currency: "INR",
    active: true,
  },
};

const providerSubscription = {
  id: "sub_provider_secret_123",
  status: "created",
  short_url: "https://rzp.io/i/test_authorization",
  customer_id: "cust_provider_secret_123",
  current_start: null,
  current_end: null,
  charge_at: null,
  ended_at: null,
};

function createDependencies() {
  const razorpay = {
    plans: {
      fetch: vi.fn().mockResolvedValue(providerPlan),
    },
    subscriptions: {
      create: vi.fn().mockResolvedValue(providerSubscription),
      cancel: vi.fn().mockImplementation(async (_id: string, atCycleEnd: boolean) => ({
        ...providerSubscription,
        status: atCycleEnd ? "active" : "cancelled",
        has_scheduled_changes: atCycleEnd,
        ended_at: atCycleEnd ? null : 1790000000,
      })),
      fetch: vi.fn().mockRejectedValue(new Error("No reconciliation response configured")),
    },
  };

  const db = {
    workspace: {
      findFirst: mocks.workspaceFindFirst,
    },
    billingPlan: {
      findFirst: mocks.billingPlanFindFirst,
    },
    billingSubscription: {
      findFirst: mocks.subscriptionFindFirst,
      create: mocks.subscriptionCreate,
      update: mocks.subscriptionUpdate,
      updateMany: mocks.subscriptionUpdateMany,
    },
  };

  return {
    db: db as unknown as typeof prisma,
    createClient: (() => razorpay) as unknown as () => RazorpayClient,
    razorpay,
  };
}

describe("createWorkspaceSubscription", () => {
  beforeEach(() => {
    vi.resetAllMocks();

    mocks.workspaceFindFirst.mockResolvedValue({
      members: [{ role: "OWNER" }],
    });

    mocks.billingPlanFindFirst.mockResolvedValue(plan);
    mocks.subscriptionFindFirst.mockResolvedValue(null);
    mocks.subscriptionCreate.mockResolvedValue(localSubscription);
    mocks.subscriptionUpdate.mockResolvedValue(localSubscription);
    mocks.subscriptionUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("rejects invalid IDs before querying the database", async () => {
    const dependencies = createDependencies();

    await expect(
      createWorkspaceSubscription(
        { ...input, userId: " " },
        dependencies,
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.workspaceFindFirst).not.toHaveBeenCalled();
  });

  it("scopes workspace access to the requesting member", async () => {
    const dependencies = createDependencies();
    mocks.workspaceFindFirst.mockResolvedValue(null);

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.workspaceFindFirst).toHaveBeenCalledWith({
      where: {
        id: input.workspaceId,
        members: {
          some: { userId: input.userId },
        },
      },
      select: {
        members: {
          where: { userId: input.userId },
          select: { role: true },
          take: 1,
        },
      },
    });

    expect(mocks.billingPlanFindFirst).not.toHaveBeenCalled();
  });

  it("denies users without billing.manage permission", async () => {
    const dependencies = createDependencies();

    mocks.workspaceFindFirst.mockResolvedValue({
      members: [{ role: "VIEWER" }],
    });

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.billingPlanFindFirst).not.toHaveBeenCalled();
  });

  it("rejects unavailable plans", async () => {
    const dependencies = createDependencies();
    mocks.billingPlanFindFirst.mockResolvedValue(null);

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(dependencies.razorpay.plans.fetch).not.toHaveBeenCalled();
  });

  it("rejects plans without a valid billing cycle count", async () => {
    const dependencies = createDependencies();

    mocks.billingPlanFindFirst.mockResolvedValue({
      ...plan,
      totalBillingCycles: null,
    });

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(dependencies.razorpay.plans.fetch).not.toHaveBeenCalled();
    expect(mocks.subscriptionCreate).not.toHaveBeenCalled();
  });

  it("rejects a workspace that already has a pending subscription", async () => {
    const dependencies = createDependencies();

    mocks.subscriptionFindFirst.mockResolvedValue({
      id: "existing_subscription",
    });

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(mocks.subscriptionFindFirst).toHaveBeenCalledWith({
      where: {
        workspaceId: input.workspaceId,
        status: {
          in: [
            "CREATED",
            "AUTHENTICATED",
            "ACTIVE",
            "PENDING",
            "HALTED",
          ],
        },
      },
      select: { id: true },
    });

    expect(mocks.subscriptionCreate).not.toHaveBeenCalled();
  });

  it("rejects a Razorpay plan whose amount or billing frequency differs", async () => {
    const dependencies = createDependencies();

    dependencies.razorpay.plans.fetch.mockResolvedValue({
      ...providerPlan,
      item: {
        ...providerPlan.item,
        amount: 99900,
      },
    });

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.subscriptionCreate).not.toHaveBeenCalled();
  });

  it("does not create a local subscription if provider plan verification fails", async () => {
    const dependencies = createDependencies();

    dependencies.razorpay.plans.fetch.mockRejectedValue(
      new Error("private provider error"),
    );

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    expect(mocks.subscriptionCreate).not.toHaveBeenCalled();
  });

  it("creates a provider subscription using server-controlled plan settings", async () => {
    const dependencies = createDependencies();

    const result = await createWorkspaceSubscription(
      input,
      dependencies,
    );

    expect(dependencies.razorpay.subscriptions.create).toHaveBeenCalledWith({
      plan_id: "plan_provider_123",
      total_count: 12,
      quantity: 1,
      customer_notify: 1,
      notes: {
        knock_subscription_id: localSubscription.id,
        knock_workspace_id: input.workspaceId,
      },
    });

    expect(mocks.subscriptionCreate).toHaveBeenCalledWith({
      data: {
        workspaceId: input.workspaceId,
        planId: input.planId,
        quantity: 1,
        status: "CREATED",
      },
      select: {
        id: true,
        status: true,
      },
    });

    expect(mocks.subscriptionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: localSubscription.id },
        data: expect.objectContaining({
          razorpaySubscriptionId: providerSubscription.id,
          razorpayCustomerId: providerSubscription.customer_id,
          status: "CREATED",
        }),
        select: {
          id: true,
          status: true,
        },
      }),
    );

    expect(result).toEqual({
      subscription: localSubscription,
      authorizationUrl: providerSubscription.short_url,
    });

    expect(JSON.stringify(result)).not.toContain(
      providerSubscription.id,
    );
    expect(JSON.stringify(result)).not.toContain(
      providerSubscription.customer_id,
    );
  });

  it("rejects a concurrent subscription insert when the database unique constraint is hit", async () => {
    const dependencies = createDependencies();

    mocks.subscriptionCreate.mockRejectedValue({
      code: "P2002",
      meta: { target: ["workspaceId"] },
    });

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "A subscription is already being created or active for this workspace.",
    });

    expect(dependencies.razorpay.subscriptions.create).not.toHaveBeenCalled();
    expect(mocks.subscriptionUpdate).not.toHaveBeenCalled();
  });
  it("marks the local record expired when provider creation fails", async () => {
    const dependencies = createDependencies();

    dependencies.razorpay.subscriptions.create.mockRejectedValue(
      new Error("private provider error"),
    );

    await expect(
      createWorkspaceSubscription(input, dependencies),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    expect(mocks.subscriptionUpdate).toHaveBeenCalledWith({
      where: { id: localSubscription.id },
      data: { status: "EXPIRED" },
    });
  });

  it("denies cancellation to members without billing permission", async () => {
    const dependencies = createDependencies();
    mocks.workspaceFindFirst.mockResolvedValue({ members: [{ role: "VIEWER" }] });

    await expect(cancelWorkspaceSubscription({
      userId: input.userId,
      workspaceId: input.workspaceId,
      subscriptionId: localSubscription.id,
      atCycleEnd: false,
    }, dependencies)).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(dependencies.razorpay.subscriptions.cancel).not.toHaveBeenCalled();
  });

  it("schedules cancellation at the end of the billing cycle", async () => {
    const dependencies = createDependencies();
    mocks.subscriptionFindFirst.mockResolvedValue({
      id: localSubscription.id,
      status: "ACTIVE",
      razorpaySubscriptionId: "sub_provider_123",
      cancelAtPeriodEnd: false,
      canceledAt: null,
      lastProviderEventAt: null,
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const result = await cancelWorkspaceSubscription({
      userId: input.userId,
      workspaceId: input.workspaceId,
      subscriptionId: localSubscription.id,
      atCycleEnd: true,
    }, dependencies);

    expect(dependencies.razorpay.subscriptions.cancel).toHaveBeenCalledWith(
      "sub_provider_123", true,
    );
    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledWith({
      where: {
        id: localSubscription.id,
        workspaceId: input.workspaceId,
        lastProviderEventAt: null,
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
      data: { cancelAtPeriodEnd: true },
    });
    expect(result.subscription.cancelAtPeriodEnd).toBe(true);
  });

  it("does not treat an unrelated scheduled change as confirmed cancellation after an ambiguous failure", async () => {
    const dependencies = createDependencies();
    mocks.subscriptionFindFirst.mockResolvedValue({
      id: localSubscription.id,
      status: "ACTIVE",
      razorpaySubscriptionId: "sub_provider_123",
      cancelAtPeriodEnd: false,
      canceledAt: null,
      lastProviderEventAt: null,
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    dependencies.razorpay.subscriptions.cancel.mockRejectedValue(
      new Error("private provider error"),
    );
    dependencies.razorpay.subscriptions.fetch.mockResolvedValue({
      ...providerSubscription,
      status: "active",
      has_scheduled_changes: true,
    });

    await expect(cancelWorkspaceSubscription({
      userId: input.userId,
      workspaceId: input.workspaceId,
      subscriptionId: localSubscription.id,
      atCycleEnd: true,
    }, dependencies)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    expect(dependencies.razorpay.subscriptions.fetch).toHaveBeenCalledWith(
      "sub_provider_123",
    );
    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
  });

  it("cancels immediately and updates the local status", async () => {
    const dependencies = createDependencies();
    mocks.subscriptionFindFirst.mockResolvedValue({
      id: localSubscription.id,
      status: "ACTIVE",
      razorpaySubscriptionId: "sub_provider_123",
      cancelAtPeriodEnd: false,
      canceledAt: null,
      lastProviderEventAt: null,
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const result = await cancelWorkspaceSubscription({
      userId: input.userId,
      workspaceId: input.workspaceId,
      subscriptionId: localSubscription.id,
      atCycleEnd: false,
    }, dependencies);

    expect(dependencies.razorpay.subscriptions.cancel).toHaveBeenCalledWith(
      "sub_provider_123", false,
    );
    expect(mocks.subscriptionUpdateMany).toHaveBeenCalledWith({
      where: {
        id: localSubscription.id,
        workspaceId: input.workspaceId,
        lastProviderEventAt: null,
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
      data: expect.objectContaining({
        status: "CANCELLED",
        cancelAtPeriodEnd: false,
        canceledAt: expect.any(Date),
      }),
    });
    expect(result.subscription.status).toBe("CANCELLED");
  });

  it("returns the latest state if a webhook wins the race", async () => {
    const dependencies = createDependencies();
    mocks.subscriptionFindFirst
      .mockResolvedValueOnce({
        id: localSubscription.id,
        status: "ACTIVE",
        razorpaySubscriptionId: "sub_provider_123",
        cancelAtPeriodEnd: false,
        canceledAt: null,
        lastProviderEventAt: null,
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      })
      .mockResolvedValueOnce({
        id: localSubscription.id,
        status: "CANCELLED",
        cancelAtPeriodEnd: false,
      });
    mocks.subscriptionUpdateMany.mockResolvedValue({ count: 0 });

    const result = await cancelWorkspaceSubscription({
      userId: input.userId,
      workspaceId: input.workspaceId,
      subscriptionId: localSubscription.id,
      atCycleEnd: false,
    }, dependencies);

    expect(mocks.subscriptionFindFirst).toHaveBeenCalledTimes(2);
    expect(result.subscription.status).toBe("CANCELLED");
  });

  it("does not update local state when Razorpay cancellation fails", async () => {
    const dependencies = createDependencies();
    mocks.subscriptionFindFirst.mockResolvedValue({
      id: localSubscription.id,
      status: "ACTIVE",
      razorpaySubscriptionId: "sub_provider_123",
      cancelAtPeriodEnd: false,
      canceledAt: null,
      lastProviderEventAt: null,
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    dependencies.razorpay.subscriptions.cancel.mockRejectedValue(
      new Error("private provider error"),
    );

    await expect(cancelWorkspaceSubscription({
      userId: input.userId,
      workspaceId: input.workspaceId,
      subscriptionId: localSubscription.id,
      atCycleEnd: false,
    }, dependencies)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });

    expect(mocks.subscriptionUpdateMany).not.toHaveBeenCalled();
  });
});
