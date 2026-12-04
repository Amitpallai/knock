import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sendVerificationEmail } from "@/lib/account-security-email";

import {
  registerUser,
  createEmailVerification,
  RateLimitExceededError,
} from "@knock/auth-server";

import {
  createOAuthAuthorizeUrl,
  validateHostedOAuthRequest,
  HostedOAuthRequestError,
} from "@/lib/hosted-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const schema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(12).max(1024),
  username: z.string().trim().regex(/^[A-Za-z0-9_-]{3,30}$/).optional(),
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  response_type: z.literal("code"),
  client_id: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(2048),
  state: z.string().min(1).max(512),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  scope: z.string().max(1000).optional(),
}).strict();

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
    // Only allow browser requests originating from this Knock host.
    const origin = request.headers.get("origin");

    if (!origin || origin !== request.nextUrl.origin) {
      return jsonResponse(
        { error: "Cross-origin sign-up requests are not allowed." },
        403,
      );
    }

    const contentLength = Number(
      request.headers.get("content-length") ?? "0",
    );

    if (
      !Number.isFinite(contentLength) ||
      contentLength < 0 ||
      contentLength > MAX_BODY_BYTES
    ) {
      return jsonResponse(
        { error: "Request body is too large." },
        413,
      );
    }

    const rawBody = await request.text();

    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return jsonResponse(
        { error: "Request body is too large." },
        413,
      );
    }

    let body: unknown;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse(
        { error: "Invalid JSON request body." },
        400,
      );
    }

    const parsed = schema.safeParse(body);

    if (!parsed.success) {
      return jsonResponse(
        { error: "Invalid sign-up request." },
        400,
      );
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

    const result = await registerUser({
      environmentId: context.environmentId,
      email: data.email,
      password: data.password,
      username: data.username,
      firstName: data.firstName,
      lastName: data.lastName,
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
    });

    // New accounts must verify their email before OAuth consent can be approved.
    try {
      const verification = await createEmailVerification({
        environmentId: context.environmentId,
        userId: result.user.id,
      });

      if (verification?.email) {
        await sendVerificationEmail({
          to: verification.email,
          token: verification.token,
        });
      }
    } catch {
      console.error("[Knock] Initial OAuth verification email delivery failed.");
    }

    const authorizeUrl = createOAuthAuthorizeUrl(context);

    const isProduction = process.env.NODE_ENV === "production";

    const response = jsonResponse(
      {
        redirectTo: authorizeUrl,
      },
      201,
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
        { error: "Too many sign-up attempts. Please try again later." },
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

    if (
      error instanceof Error &&
      error.message === "A valid email address is required."
    ) {
      return jsonResponse(
        { error: "Please enter a valid email address." },
        400,
      );
    }

    if (
      error instanceof Error &&
      error.message === "An account with this email or username already exists."
    ) {
      return jsonResponse(
        { error: "An account with this email or username already exists. Try signing in instead." },
        409,
      );
    }

    console.error("[Knock OAuth sign-up]", error);

    return jsonResponse(
      { error: "Unable to create your account. Please try again." },
      500,
    );
  }
}