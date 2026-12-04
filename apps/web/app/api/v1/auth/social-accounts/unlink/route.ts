import { NextRequest } from "next/server";
import { z } from "zod";
import {
  RateLimitExceededError,
  SocialAccountLinkingError,
  unlinkSocialAccount,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import {
  readSecurityBody,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  provider: z.enum(["google", "github"]),
  password: z.string().min(1).max(1024),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const parsed = await readSecurityBody(request, bodySchema);

    if ("response" in parsed) {
      return parsed.response;
    }

    const result = await unlinkSocialAccount({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      provider: parsed.data.provider,
      password: parsed.data.password,
    });

    return securityJson({ success: true, ...result });
  } catch (error) {
    if (error instanceof SocialAccountLinkingError) {
      const status =
        error.code === "USER_NOT_FOUND" ? 404 :
        error.code === "INVALID_PASSWORD" ? 401 :
        error.code === "REAUTHENTICATION_REQUIRED" ? 403 :
        error.code === "RATE_LIMITED" ? 429 :
        error.code === "IDENTITY_NOT_FOUND" ? 404 :
        error.code === "LAST_SIGN_IN_METHOD" ? 409 :
        error.code === "IDENTITY_CONFLICT" ? 409 :
        400;

      return securityJson(
        { error: error.message, code: error.code },
        status,
      );
    }

    if (error instanceof RateLimitExceededError) {
      return securityJson(
        { error: "Too many attempts. Please try again later." },
        429,
      );
    }

    console.error("[Knock social account unlink]", error);
    return securityJson(
      { error: "Unable to unlink this social account." },
      500,
    );
  }
}