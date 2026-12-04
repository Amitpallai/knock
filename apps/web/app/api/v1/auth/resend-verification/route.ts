import { NextRequest } from "next/server";
import { z } from "zod";
import {
  requestEmailVerification,
  RateLimitExceededError,
} from "@knock/auth-server";
import { sendVerificationEmail } from "@/lib/account-security-email";
import {
  readSecurityBody,
  resolveSecurityEnvironment,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().trim().email().max(320),
}).strict();

const genericResponse = {
  message: "If an unverified account exists for that email, a verification link will be sent.",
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

    const result = await requestEmailVerification({
      environmentId: environment.environmentId,
      email: body.data.email,
    });

    if (result?.email) {
      try {
        await sendVerificationEmail({
          to: result.email,
          token: result.token,
        });
      } catch {
        console.error("[Knock] Verification email delivery failed.");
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

    console.error("[Knock resend verification]", error);

    return securityJson(
      { error: "Unable to process this request. Please try again." },
      500,
    );
  }
}