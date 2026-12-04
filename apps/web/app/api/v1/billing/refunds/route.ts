import { NextRequest } from "next/server";
import { z } from "zod";

import {
  BillingError,
  createWorkspaceRefund,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import {
  readSecurityBody,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const refundSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128),
  paymentId: z.string().trim().min(1).max(128),
  amountPaise: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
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

    const body = await readSecurityBody(request, refundSchema);

    if ("response" in body) {
      return body.response;
    }

    const idempotencyKey = request.headers.get("Idempotency-Key") ?? "";

    const result = await createWorkspaceRefund({
      userId: auth.session.userId,
      workspaceId: body.data.workspaceId,
      paymentId: body.data.paymentId,
      amountPaise: body.data.amountPaise,
      idempotencyKey,
    });

    return securityJson({
      success: true,
      refund: {
        id: result.refund.id,
        amountPaise: result.refund.amountPaise,
        currency: result.refund.currency,
        status: result.refund.status,
        requestState: result.refund.requestState,
      },
    }, 202);
  } catch (error) {
    if (error instanceof BillingError) {
      return securityJson(
        { error: error.message, code: error.code },
        billingErrorStatus(error.code),
      );
    }

    console.error("[Knock billing refund] Request failed.");
    return securityJson(
      { error: "Unable to process the refund request." },
      500,
    );
  }
}