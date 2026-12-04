import { NextRequest } from "next/server";
import { z } from "zod";

import {
  BillingError,
  cancelWorkspaceSubscription,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import {
  readSecurityBody,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cancellationSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128),
  atCycleEnd: z.boolean(),
}).strict();

function billingErrorStatus(code: BillingError["code"]): number {
  switch (code) {
    case "INVALID_INPUT":
      return 400;
    case "FORBIDDEN":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "PROVIDER_ERROR":
      return 502;
  }
}

type RouteContext = {
  params: Promise<{ subscriptionId: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const { subscriptionId } = await context.params;

    const body = await readSecurityBody(request, cancellationSchema);

    if ("response" in body) {
      return body.response;
    }

    const result = await cancelWorkspaceSubscription({
      userId: auth.session.userId,
      workspaceId: body.data.workspaceId,
      subscriptionId,
      atCycleEnd: body.data.atCycleEnd,
    });

    return securityJson({
      success: true,
      subscription: {
        id: result.subscription.id,
        status: result.subscription.status,
        cancelAtPeriodEnd: result.subscription.cancelAtPeriodEnd,
      },
    });
  } catch (error) {
    if (error instanceof BillingError) {
      return securityJson(
        { error: error.message, code: error.code },
        billingErrorStatus(error.code),
      );
    }

    console.error("[Knock billing cancellation] Request failed.");
    return securityJson(
      { error: "Unable to cancel the subscription." },
      500,
    );
  }
}