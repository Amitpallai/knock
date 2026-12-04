import { NextRequest } from "next/server";
import { z } from "zod";
import { PasskeyError, startPasskeyRegistration } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({}).strict();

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

    return securityJson(
      await startPasskeyRegistration({
        environmentId: auth.environmentId,
        userId: auth.session.userId,
        origin: request.nextUrl.origin,
      }),
    );
  } catch (error) {
    if (error instanceof PasskeyError) {
      const status =
        error.code === "CONFIGURATION"
          ? 503
          : error.code === "RATE_LIMITED"
            ? 429
            : error.code === "USER_NOT_FOUND"
              ? 404
              : 400;
      return securityJson({ error: error.message, code: error.code }, status);
    }

    console.error("[Knock passkey registration options]", error);
    return securityJson(
      { error: "Unable to start passkey registration." },
      500,
    );
  }
}
