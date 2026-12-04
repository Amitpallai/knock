import { NextRequest } from "next/server";
import {
  getMfaStatus,
  MfaError,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, false);

    if ("response" in auth) {
      return auth.response;
    }

    const status = await getMfaStatus(
      auth.environmentId,
      auth.session.userId,
    );

    return securityJson({ mfa: status });
  } catch (error) {
    if (error instanceof MfaError) {
      return securityJson(
        { error: error.message, code: error.code },
        error.code === "USER_NOT_FOUND" ? 404 : 400,
      );
    }

    console.error("[Knock MFA status]", error);
    return securityJson(
      { error: "Unable to retrieve MFA status." },
      500,
    );
  }
}
