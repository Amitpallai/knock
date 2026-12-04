import { NextRequest } from "next/server";
import { z } from "zod";
import {
  confirmMfaEnrollment,
  MfaError,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import {
  readSecurityBody,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  code: z.string().regex(/^\d{6}$/),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const body = await readSecurityBody(request, schema);

    if ("response" in body) {
      return body.response;
    }

    const result = await confirmMfaEnrollment({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      code: body.data.code,
    });

    return securityJson({
      success: true,
      enabled: result.enabled,
      recoveryCodes: result.recoveryCodes,
    });
  } catch (error) {
    if (error instanceof MfaError) {
      const status =
        error.code === "USER_NOT_FOUND" ? 404 :
        error.code === "MFA_ALREADY_ENABLED" ? 409 :
        error.code === "RATE_LIMITED" ? 429 :
        400;

      return securityJson(
        { error: error.message, code: error.code },
        status,
      );
    }

    console.error("[Knock MFA confirmation]", error);
    return securityJson(
      { error: "Unable to confirm MFA enrollment." },
      500,
    );
  }
}
