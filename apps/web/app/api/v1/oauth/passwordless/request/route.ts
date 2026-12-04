import { NextRequest } from "next/server";
import { z } from "zod";
import {
  PasswordlessError,
  RateLimitExceededError,
  OrganizationSsoError,
  requestPasswordlessSignIn,
} from "@knock/auth-server";
import { sendEmailOtp, sendMagicLinkEmail } from "@/lib/account-security-email";
import {
  validateHostedOAuthRequest,
  HostedOAuthRequestError,
} from "@/lib/hosted-oauth";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z
  .object({
    email: z.string().trim().email().max(320),
    method: z.enum(["magic_link", "email_otp"]),
    response_type: z.literal("code"),
    client_id: z.string().min(1).max(200),
    redirect_uri: z.string().min(1).max(2048),
    state: z.string().min(1).max(512),
    code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    code_challenge_method: z.literal("S256"),
    scope: z.string().max(1000).optional(),
  })
  .strict();

const genericResponse = {
  message:
    "If an account exists for that email, sign-in instructions will be sent.",
};

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return securityJson(
        { error: "Cross-origin sign-in requests are not allowed." },
        403,
      );
    }

    const body = await readSecurityBody(request, schema);

    if ("response" in body) {
      return body.response;
    }

    const data = body.data;
    const context = await validateHostedOAuthRequest({
      responseType: data.response_type,
      clientId: data.client_id,
      redirectUri: data.redirect_uri,
      state: data.state,
      codeChallenge: data.code_challenge,
      codeChallengeMethod: data.code_challenge_method,
      scope: data.scope,
    });

    if (!context.signInMethods.includes(data.method)) {
      return securityJson(
        {
          code: "SIGN_IN_METHOD_DISABLED",
          error: "This sign-in method is not enabled for this application.",
        },
        403,
      );
    }

    const result = await requestPasswordlessSignIn({
      environmentId: context.environmentId,
      email: data.email,
      method: data.method,
      context,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
    });

    if (result) {
      try {
        if (data.method === "magic_link") {
          await sendMagicLinkEmail({
            to: result.email,
            token: result.token,
          });
        } else {
          await sendEmailOtp({
            to: result.email,
            code: result.token,
          });
        }
      } catch {
        console.error("[Knock] Passwordless email delivery failed.");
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

    if (error instanceof OrganizationSsoError && error.code === "SSO_REQUIRED") {
      return securityJson(
        { error: error.message, code: error.code },
        403,
      );
    }

    if (
      error instanceof PasswordlessError ||
      error instanceof HostedOAuthRequestError
    ) {
      return securityJson(
        { error: "The sign-in request is invalid or expired." },
        400,
      );
    }

    console.error("[Knock passwordless request]", error);
    return securityJson(
      { error: "Unable to process this request. Please try again." },
      500,
    );
  }
}
