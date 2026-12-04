import { NextRequest } from "next/server";
import { z } from "zod";

import {
  BillingError,
  createWorkspaceSubscription,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import {
  readSecurityBody,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const subscriptionSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128),
  planId: z.string().trim().min(1).max(128),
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

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const body = await readSecurityBody(request, subscriptionSchema);

    if ("response" in body) {
      return body.response;
    }

    const result = await createWorkspaceSubscription({
      userId: auth.session.userId,
      workspaceId: body.data.workspaceId,
      planId: body.data.planId,
    });

    return securityJson(
      {
        subscription: {
          id: result.subscription.id,
          status: result.subscription.status,
        },
        authorizationUrl: result.authorizationUrl,
      },
      201,
    );
  } catch (error) {
    if (error instanceof BillingError) {
      return securityJson(
        { error: error.message, code: error.code },
        billingErrorStatus(error.code),
      );
    }

    console.error("[Knock billing subscription] Request failed.");
    return securityJson(
      { error: "Unable to create the subscription." },
      500,
    );
  }
}