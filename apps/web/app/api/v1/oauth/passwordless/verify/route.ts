import { NextRequest } from "next/server";
import { z } from "zod";
import {
  PasswordlessError,
  RateLimitExceededError,
  OrganizationSsoError,
  createSession,
  verifyPasswordlessSignIn,
} from "@knock/auth-server";
import {
  createOAuthAuthenticationResponse,
  HostedOAuthRequestError,
  restoreHostedOAuthContext,
  validateHostedOAuthRequest,
} from "@/lib/hosted-oauth";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.discriminatedUnion("method", [
  z
    .object({
      method: z.literal("magic_link"),
      token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    })
    .strict(),
  z
    .object({
      method: z.literal("email_otp"),
      email: z.string().trim().email().max(320),
      token: z.string().regex(/^\d{6}$/),
      response_type: z.literal("code"),
      client_id: z.string().min(1).max(200),
      redirect_uri: z.string().min(1).max(2048),
      state: z.string().min(1).max(512),
      code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      code_challenge_method: z.literal("S256"),
      scope: z.string().max(1000).optional(),
    })
    .strict(),
]);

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

    const oauthContext =
      body.data.method === "email_otp"
        ? await validateHostedOAuthRequest({
            responseType: body.data.response_type,
            clientId: body.data.client_id,
            redirectUri: body.data.redirect_uri,
            state: body.data.state,
            codeChallenge: body.data.code_challenge,
            codeChallengeMethod: body.data.code_challenge_method,
            scope: body.data.scope,
          })
        : null;

    const result = await verifyPasswordlessSignIn({
      method: body.data.method,
      token: body.data.token,
      ...(body.data.method === "email_otp"
        ? {
            email: body.data.email,
            environmentId: oauthContext?.environmentId,
          }
        : {}),
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
    });

    if (!result) {
      return securityJson(
        { error: "The sign-in code is invalid, expired, or already used." },
        401,
      );
    }

    const context = await restoreHostedOAuthContext(result.context);

    if (!context.signInMethods.includes(body.data.method)) {
      return securityJson(
        {
          code: "SIGN_IN_METHOD_DISABLED",
          error: "This sign-in method is not enabled for this application.",
        },
        403,
      );
    }

    if (result.mfaRequired) {
      return createOAuthAuthenticationResponse(context, result);
    }

    const session = await createSession({
      environmentId: result.environmentId,
      userId: result.userId,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
    });

    return createOAuthAuthenticationResponse(context, {
      mfaRequired: false,
      session,
    });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return securityJson(
        { error: "Too many attempts. Please try again later." },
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
        { error: "The sign-in code is invalid, expired, or already used." },
        401,
      );
    }

    console.error("[Knock passwordless verification]", error);
    return securityJson(
      { error: "Unable to complete sign-in. Please try again." },
      500,
    );
  }
}
