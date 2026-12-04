import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readLimitedRequestText } from "@/lib/read-limited-request-text";

import {
  signIn,
  RateLimitExceededError,
  OrganizationSsoError,
  getSecurityPolicy,
} from "@knock/auth-server";
import { sendLoginNotificationEmail } from "@/lib/account-security-email";

import {
  createOAuthAuthorizeUrl,
  validateHostedOAuthRequest,
  HostedOAuthRequestError,
} from "@/lib/hosted-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const schema = z
  .object({
    identifier: z.string().trim().min(1).max(320).optional(),
    email: z.string().trim().min(1).max(320).optional(),
    password: z.string().min(1).max(1024),
    response_type: z.literal("code"),
    client_id: z.string().min(1).max(200),
    redirect_uri: z.string().min(1).max(2048),
    state: z.string().min(1).max(512),
    code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    code_challenge_method: z.literal("S256"),
    scope: z.string().max(1000).optional(),
  })
  .strict()
  .refine(
    (data) =>
      Boolean(data.identifier || data.email) &&
      !(data.identifier && data.email),
    {
      path: ["identifier"],
    },
  )
  .transform((data) => ({
    ...data,
    identifier: data.identifier ?? data.email ?? "",
  }));

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
    },
  });
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");

    if (!origin || origin !== request.nextUrl.origin) {
      return jsonResponse(
        { error: "Cross-origin sign-in requests are not allowed." },
        403,
      );
    }

    const rawBody = await readLimitedRequestText(request, MAX_BODY_BYTES);

    if (rawBody === null) {
      return jsonResponse({ error: "Request body is too large." }, 413);
    }

    let body: unknown;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON request body." }, 400);
    }

    const parsed = schema.safeParse(body);

    if (!parsed.success) {
      return jsonResponse({ error: "Invalid sign-in request." }, 400);
    }

    const data = parsed.data;

    const context = await validateHostedOAuthRequest({
      responseType: data.response_type,
      clientId: data.client_id,
      redirectUri: data.redirect_uri,
      state: data.state,
      codeChallenge: data.code_challenge,
      codeChallengeMethod: data.code_challenge_method,
      scope: data.scope,
    });

    if (!context.signInMethods.includes("password")) {
      return jsonResponse(
        {
          code: "SIGN_IN_METHOD_DISABLED",
          error: "Password sign-in is not enabled for this application.",
        },
        403,
      );
    }

    const result = await signIn({
      environmentId: context.environmentId,
      identifier: data.identifier,
      password: data.password,
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      mfaContext: context,
    });

    if (result.mfaRequired) {
      return jsonResponse(
        {
          mfaRequired: true,
          challengeToken: result.challengeToken,
          expiresIn: result.expiresIn,
        },
        200,
      );
    }

    try {
      const policy = await getSecurityPolicy(context.environmentId);
      if (policy.loginNotificationsEnabled && result.user.email) {
        await sendLoginNotificationEmail({
          to: result.user.email,
          ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
          userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
          riskScore: 0,
          suspicious: false,
        });
      }
    } catch (error) {
      console.error("Unable to send login notification.", error);
    }

    const authorizeUrl = createOAuthAuthorizeUrl(context);

    const isProduction = process.env.NODE_ENV === "production";
    const response = jsonResponse(
      { redirectTo: authorizeUrl },
      200,
    );

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_session"
        : "knock_session",
      value: result.session.token,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: result.session.session.expiresAt,
    });

    return response;
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return NextResponse.json(
        { error: "Too many sign-in attempts. Please try again later." },
        {
          status: 429,
          headers: {
            "Retry-After": String(error.retryAfterSeconds),
            "Cache-Control": "no-store",
          },
        },
      );
    }

    if (error instanceof HostedOAuthRequestError) {
      return jsonResponse(
        { error: "This authorization request is invalid or expired." },
        400,
      );
    }

    if (error instanceof OrganizationSsoError && error.code === "SSO_REQUIRED") {
      return jsonResponse(
        { error: error.message, code: error.code },
        403,
      );
    }

    if (error instanceof Error && error.message === "Invalid email or password.") {
      return jsonResponse(
        { error: "Invalid email/username or password." },
        401,
      );
    }

    console.error("[Knock OAuth sign-in]", error);

    return jsonResponse(
      { error: "Unable to complete sign-in. Please try again." },
      500,
    );
  }
}
