import { prisma } from "database";
import type { Subscriptions } from "razorpay/dist/types/subscriptions";
import type { BillingSubscriptionStatus } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";
import { BillingError } from "./billing";
import { createRazorpayClient } from "./providers/razorpay-security";

type SubscriptionDependencies = {
  db: typeof prisma;
  createClient: typeof createRazorpayClient;
};

const defaultDependencies: SubscriptionDependencies = {
  db: prisma,
  createClient: createRazorpayClient,
};

const ACTIVE_SUBSCRIPTION_STATUSES: BillingSubscriptionStatus[] = [
  "CREATED",
  "AUTHENTICATED",
  "ACTIVE",
  "PENDING",
  "HALTED",
];

function normalizeId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new BillingError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }

  return value.trim();
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}
function mapRazorpayStatus(
  status: string,
): BillingSubscriptionStatus {
  switch (status) {
    case "created":
      return "CREATED";
    case "authenticated":
      return "AUTHENTICATED";
    case "active":
      return "ACTIVE";
    case "pending":
      return "PENDING";
    case "halted":
      return "HALTED";
    case "cancelled":
      return "CANCELLED";
    case "completed":
      return "COMPLETED";
    case "expired":
      return "EXPIRED";
    default:
      throw new BillingError(
        "Razorpay returned an unsupported subscription status.",
        "PROVIDER_ERROR",
      );
  }
}

function unixDate(value?: number | null): Date | undefined {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return undefined;
  }

  const date = new Date(value * 1000);

  return Number.isNaN(date.getTime()) ? undefined : date;
}

export async function createWorkspaceSubscription(
  input: {
    userId: string;
    workspaceId: string;
    planId: string;
  },
  dependencies: SubscriptionDependencies = defaultDependencies,
) {
  const userId = normalizeId(input.userId, "user ID");
  const workspaceId = normalizeId(input.workspaceId, "workspace ID");
  const planId = normalizeId(input.planId, "plan ID");

  const workspace = await dependencies.db.workspace.findFirst({
    where: {
      id: workspaceId,
      members: {
        some: { userId },
      },
    },
    select: {
      members: {
        where: { userId },
        select: { role: true },
        take: 1,
      },
    },
  });

  if (!workspace) {
    throw new BillingError(
      "Workspace not found or access denied.",
      "NOT_FOUND",
    );
  }

  const role = workspace.members[0]?.role;

  if (!role || !hasWorkspacePermission(role, "billing.manage")) {
    throw new BillingError(
      "Your workspace role cannot manage billing.",
      "FORBIDDEN",
    );
  }

  const plan = await dependencies.db.billingPlan.findFirst({
    where: {
      id: planId,
      isActive: true,
    },
    select: {
      id: true,
      name: true,
      amountPaise: true,
      currency: true,
      interval: true,
      intervalCount: true,
      totalBillingCycles: true,
      razorpayPlanId: true,
    },
  });

  if (!plan) {
    throw new BillingError(
      "The selected billing plan is unavailable.",
      "NOT_FOUND",
    );
  }

  if (
    !plan.razorpayPlanId ||
    !Number.isSafeInteger(plan.amountPaise) ||
    plan.amountPaise <= 0 ||
    !Number.isSafeInteger(plan.intervalCount) ||
    plan.intervalCount <= 0 ||
    !Number.isSafeInteger(plan.totalBillingCycles) ||
    !plan.totalBillingCycles ||
    plan.totalBillingCycles <= 0 ||
    !/^[A-Z]{3}$/.test(plan.currency)
  ) {
    throw new BillingError(
      "The selected billing plan is not configured for subscriptions.",
      "INVALID_INPUT",
    );
  }

  const existingSubscription =
    await dependencies.db.billingSubscription.findFirst({
      where: {
        workspaceId,
        status: {
          in: ACTIVE_SUBSCRIPTION_STATUSES,
        },
      },
      select: { id: true },
    });

  if (existingSubscription) {
    throw new BillingError(
      "This workspace already has a pending or active subscription.",
      "CONFLICT",
    );
  }

  const client = dependencies.createClient();

  let providerPlan;

  try {
    providerPlan = await client.plans.fetch(plan.razorpayPlanId);
  } catch {
    throw new BillingError(
      "Unable to verify the configured payment plan.",
      "PROVIDER_ERROR",
    );
  }

  const expectedPeriod =
    plan.interval === "MONTHLY" ? "monthly" : "yearly";

  if (
    providerPlan.period !== expectedPeriod ||
    providerPlan.interval !== plan.intervalCount ||
    Number(providerPlan.item.amount) !== plan.amountPaise ||
    providerPlan.item.currency.toUpperCase() !==
      plan.currency.toUpperCase() ||
    providerPlan.item.active !== true
  ) {
    throw new BillingError(
      "The configured Razorpay plan does not match the local billing plan.",
      "INVALID_INPUT",
    );
  }

  const localSubscription =
    await dependencies.db.billingSubscription
      .create({
        data: {
          workspaceId,
          planId: plan.id,
          quantity: 1,
          status: "CREATED",
        },
        select: {
          id: true,
          status: true,
        },
      })
      .catch((error: unknown) => {
        if (isUniqueConstraintViolation(error)) {
          throw new BillingError(
            "A subscription is already being created or active for this workspace.",
            "CONFLICT",
          );
        }

        throw error;
      });

  let providerSubscription;

  try {
    providerSubscription = await client.subscriptions.create({
      plan_id: plan.razorpayPlanId,
      total_count: plan.totalBillingCycles,
      quantity: 1,
      customer_notify: 1,
      notes: {
        knock_subscription_id: localSubscription.id,
        knock_workspace_id: workspaceId,
      },
    });
  } catch {
    try {
      await dependencies.db.billingSubscription.update({
        where: { id: localSubscription.id },
        data: { status: "EXPIRED" },
      });
    } catch {
      // Keep the original provider error generic.
      // Reconciliation can inspect this local record later.
    }

    throw new BillingError(
      "Unable to create the subscription with the payment provider.",
      "PROVIDER_ERROR",
    );
  }

  if (
    typeof providerSubscription.id !== "string" ||
    !providerSubscription.id.trim() ||
    typeof providerSubscription.short_url !== "string" ||
    !providerSubscription.short_url.startsWith("https://")
  ) {
    throw new BillingError(
      "The payment provider returned an invalid subscription response.",
      "PROVIDER_ERROR",
    );
  }

  const status = mapRazorpayStatus(providerSubscription.status);

  const updatedSubscription =
    await dependencies.db.billingSubscription.update({
      where: { id: localSubscription.id },
      data: {
        razorpaySubscriptionId: providerSubscription.id,
        razorpayCustomerId: providerSubscription.customer_id ?? undefined,
        status,
        ...(unixDate(providerSubscription.current_start) && {
          currentPeriodStart: unixDate(providerSubscription.current_start),
        }),
        ...(unixDate(providerSubscription.current_end) && {
          currentPeriodEnd: unixDate(providerSubscription.current_end),
        }),
        ...(unixDate(providerSubscription.charge_at) && {
          nextChargeAt: unixDate(providerSubscription.charge_at),
        }),
        ...(status === "CANCELLED" &&
          unixDate(providerSubscription.ended_at) && {
            canceledAt: unixDate(providerSubscription.ended_at),
          }),
      },
      select: {
        id: true,
        status: true,
      },
    });

  return {
    subscription: updatedSubscription,
    authorizationUrl: providerSubscription.short_url,
  };
}



export async function cancelWorkspaceSubscription(
  input: {
    userId: string;
    workspaceId: string;
    subscriptionId: string;
    atCycleEnd: boolean;
  },
  dependencies: SubscriptionDependencies = defaultDependencies,
) {
  const userId = normalizeId(input.userId, "user ID");
  const workspaceId = normalizeId(input.workspaceId, "workspace ID");
  const subscriptionId = normalizeId(input.subscriptionId, "subscription ID");

  if (typeof input.atCycleEnd !== "boolean") {
    throw new BillingError(
      "A valid cancellation mode is required.",
      "INVALID_INPUT",
    );
  }

  const workspace = await dependencies.db.workspace.findFirst({
    where: {
      id: workspaceId,
      members: { some: { userId } },
    },
    select: {
      members: {
        where: { userId },
        select: { role: true },
        take: 1,
      },
    },
  });

  if (!workspace) {
    throw new BillingError(
      "Workspace not found or access denied.",
      "NOT_FOUND",
    );
  }

  const role = workspace.members[0]?.role;

  if (!role || !hasWorkspacePermission(role, "billing.manage")) {
    throw new BillingError(
      "Your workspace role cannot manage billing.",
      "FORBIDDEN",
    );
  }

  const subscription =
    await dependencies.db.billingSubscription.findFirst({
      where: {
        id: subscriptionId,
        workspaceId,
      },
      select: {
        id: true,
        status: true,
        razorpaySubscriptionId: true,
        cancelAtPeriodEnd: true,
        canceledAt: true,
        lastProviderEventAt: true,
        updatedAt: true,
      },
    });

  if (!subscription) {
    throw new BillingError("Subscription not found.", "NOT_FOUND");
  }

  if (subscription.status === "CANCELLED") {
    return {
      subscription: {
        id: subscription.id,
        status: subscription.status,
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      },
    };
  }

  if (
    subscription.status === "COMPLETED" ||
    subscription.status === "EXPIRED"
  ) {
    throw new BillingError(
      "This subscription can no longer be cancelled.",
      "CONFLICT",
    );
  }

  if (!subscription.razorpaySubscriptionId) {
    throw new BillingError(
      "The subscription is not linked to the payment provider.",
      "CONFLICT",
    );
  }

  if (input.atCycleEnd && subscription.cancelAtPeriodEnd) {
    return {
      subscription: {
        id: subscription.id,
        status: subscription.status,
        cancelAtPeriodEnd: true,
      },
    };
  }

  const client = dependencies.createClient();

  type ProviderSubscription = Subscriptions.RazorpaySubscription;

  const isCancellationConfirmed = (
    provider: ProviderSubscription,
  ): boolean => {
    if (input.atCycleEnd) {
      return (
        provider.status !== "cancelled" &&
        provider.has_scheduled_changes === true
      );
    }

    return provider.status === "cancelled";
  };

  let providerSubscription: ProviderSubscription;
  let cancellationRequestSucceeded = false;

  try {
    providerSubscription = await client.subscriptions.cancel(
      subscription.razorpaySubscriptionId,
      input.atCycleEnd,
    );
    cancellationRequestSucceeded = true;
  } catch {
    // A fetch can reconcile an immediate cancellation, but cannot prove
    // that a generic scheduled change is specifically a cancellation.
    try {
      providerSubscription = await client.subscriptions.fetch(
        subscription.razorpaySubscriptionId,
      );
    } catch {
      throw new BillingError(
        "Cancellation could not be confirmed with the payment provider. Refresh the subscription before retrying.",
        "PROVIDER_ERROR",
      );
    }

    if (
      input.atCycleEnd ||
      providerSubscription.status !== "cancelled"
    ) {
      throw new BillingError(
        "Cancellation could not be confirmed with the payment provider. Refresh the subscription before retrying.",
        "PROVIDER_ERROR",
      );
    }
  }

  if (input.atCycleEnd) {
    if (
      !cancellationRequestSucceeded ||
      providerSubscription.status === "cancelled" ||
      providerSubscription.has_scheduled_changes !== true
    ) {
      throw new BillingError(
        "The payment provider did not confirm the requested end-of-cycle cancellation.",
        "PROVIDER_ERROR",
      );
    }
  } else if (providerSubscription.status !== "cancelled") {
    // For immediate cancellation, fetch can confirm the final provider state.
    try {
      providerSubscription = await client.subscriptions.fetch(
        subscription.razorpaySubscriptionId,
      );
    } catch {
      throw new BillingError(
        "The payment provider did not confirm the cancellation.",
        "PROVIDER_ERROR",
      );
    }

    if (providerSubscription.status !== "cancelled") {
      throw new BillingError(
        "The payment provider did not confirm the requested cancellation.",
        "PROVIDER_ERROR",
      );
    }
  }

  const updateData = input.atCycleEnd
    ? { cancelAtPeriodEnd: true }
    : {
        status: "CANCELLED" as const,
        cancelAtPeriodEnd: false,
        canceledAt: unixDate(providerSubscription.ended_at) ?? new Date(),
      };

  // updatedAt protects against concurrent local changes, including changes
  // whose provider event timestamp happens to be identical.
  const updateResult =
    await dependencies.db.billingSubscription.updateMany({
      where: {
        id: subscription.id,
        workspaceId,
        lastProviderEventAt: subscription.lastProviderEventAt,
        updatedAt: subscription.updatedAt,
      },
      data: updateData,
    });

  if (updateResult.count === 1) {
    return {
      subscription: {
        id: subscription.id,
        status: input.atCycleEnd ? subscription.status : "CANCELLED",
        cancelAtPeriodEnd: input.atCycleEnd,
      },
    };
  }

  // A webhook or another request changed the record while the provider
  // request was in flight. Only report success if the requested state won.
  const latest =
    await dependencies.db.billingSubscription.findFirst({
      where: {
        id: subscription.id,
        workspaceId,
      },
      select: {
        id: true,
        status: true,
        cancelAtPeriodEnd: true,
      },
    });

  if (!latest) {
    throw new BillingError("Subscription not found.", "NOT_FOUND");
  }

  const requestedStateIsPresent = input.atCycleEnd
    ? latest.cancelAtPeriodEnd === true
    : latest.status === "CANCELLED";

  if (!requestedStateIsPresent) {
    throw new BillingError(
      "The subscription changed during cancellation. Refresh its status before continuing.",
      "CONFLICT",
    );
  }

  return { subscription: latest };
}