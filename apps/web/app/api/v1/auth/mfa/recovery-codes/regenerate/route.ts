import { NextRequest } from "next/server";
import { z } from "zod";
import {
  regenerateMfaRecoveryCodes,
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
  password: z.string().min(1).max(1024),
  code: z.string().min(1).max(128),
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

    const result = await regenerateMfaRecoveryCodes({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      password: body.data.password,
      code: body.data.code,
    });

    return securityJson({
      success: true,
      recoveryCodes: result.recoveryCodes,
    });
  } catch (error) {
    if (error instanceof MfaError) {
      const status =
        error.code === "USER_NOT_FOUND" ? 404 :
        error.code === "RATE_LIMITED" ? 429 :
        error.code === "INVALID_PROOF" ||
        error.code === "INVALID_PASSWORD" ||
        error.code === "INVALID_CODE" ? 401 :
        error.code === "REAUTHENTICATION_REQUIRED" ? 403 :
        error.code === "MFA_NOT_ENABLED" ? 409 :
        400;

      return securityJson(
        { error: error.message, code: error.code },
        status,
      );
    }

    console.error("[Knock MFA recovery-code regeneration]", error);
    return securityJson(
      { error: "Unable to regenerate MFA recovery codes." },
      500,
    );
  }
}
