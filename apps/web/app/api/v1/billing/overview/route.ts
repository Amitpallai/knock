import { NextRequest } from "next/server";
import { z } from "zod";

import {
  BillingError,
  getWorkspaceBillingOverview,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const workspaceIdSchema = z.string().trim().min(1).max(128);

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

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, false);

    if ("response" in auth) {
      return auth.response;
    }

    const parsedWorkspaceId = workspaceIdSchema.safeParse(
      request.nextUrl.searchParams.get("workspaceId"),
    );

    if (!parsedWorkspaceId.success) {
      return securityJson(
        { error: "A valid workspaceId query parameter is required." },
        400,
      );
    }

    const overview = await getWorkspaceBillingOverview({
      userId: auth.session.userId,
      workspaceId: parsedWorkspaceId.data,
    });

    return securityJson({ overview });
  } catch (error) {
    if (error instanceof BillingError) {
      return securityJson(
        { error: error.message, code: error.code },
        billingErrorStatus(error.code),
      );
    }

    console.error("[Knock billing overview] Request failed.");
    return securityJson(
      { error: "Unable to load the billing overview." },
      500,
    );
  }
}