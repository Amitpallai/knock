import { NextRequest } from "next/server";
import { z } from "zod";
import {
  requestPasswordReset,
  RateLimitExceededError,
} from "@knock/auth-server";
import { sendPasswordResetEmail } from "@/lib/account-security-email";
import {
  readSecurityBody,
  resolveSecurityEnvironment,
  safeOAuthReturnTo,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().trim().email().max(320),
  returnTo: z.string().max(4096).optional(),
}).strict();

const genericResponse = {
  message: "If an account exists for that email, password reset instructions will be sent.",
};

export async function POST(request: NextRequest) {
  try {
    const environment = await resolveSecurityEnvironment(request);

    if ("response" in environment) {
      return environment.response;
    }

    const body = await readSecurityBody(request, schema);

    if ("response" in body) {
      return body.response;
    }

    const result = await requestPasswordReset({
      environmentId: environment.environmentId,
      email: body.data.email,
    });

    if (result?.email) {
      try {
        await sendPasswordResetEmail({
          to: result.email,
          token: result.token,
          returnTo: safeOAuthReturnTo(body.data.returnTo),
        });
      } catch {
        console.error("[Knock] Password reset email delivery failed.");
      }
    }

    return securityJson(genericResponse);
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return securityJson(
        { error: "Too many requests. Please try again later." },
        429,
      );
    }

    console.error("[Knock password reset request]", error);

    return securityJson(
      { error: "Unable to process this request. Please try again." },
      500,
    );
  }
}