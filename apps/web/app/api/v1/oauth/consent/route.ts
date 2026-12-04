import { isEmailVerificationRequired } from "@/lib/email-verification";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthorizationCodeError,
  createAuthorizationCode,
  validateSession,
} from "@knock/auth-server";

import {
  createOAuthCallbackUrl,
  createOAuthErrorCallbackUrl,
  validateHostedOAuthRequest,
  HostedOAuthRequestError,
} from "@/lib/hosted-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const schema = z.object({
  decision: z.enum(["approve", "deny"]),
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
    const origin = request.headers.get("origin");

    if (!origin || origin !== request.nextUrl.origin) {
      return jsonResponse(
        { error: "Cross-origin consent requests are not allowed." },
        403,
      );
    }

    const contentType = request.headers.get("content-type") ?? "";

    if (!contentType.toLowerCase().startsWith("application/json")) {
      return jsonResponse(
        { error: "Content-Type must be application/json." },
        415,
      );
    }

    const contentLengthHeader = request.headers.get("content-length");

    if (contentLengthHeader !== null) {
      if (!/^\d+$/.test(contentLengthHeader)) {
        return jsonResponse({ error: "Invalid content length." }, 400);
      }

      const contentLength = Number(contentLengthHeader);

      if (!Number.isSafeInteger(contentLength)) {
        return jsonResponse({ error: "Invalid content length." }, 400);
      }

      if (contentLength > MAX_BODY_BYTES) {
        return jsonResponse({ error: "Request body is too large." }, 413);
      }
    }

    const rawBody = await request.text();

    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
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
      return jsonResponse({ error: "Invalid consent request." }, 400);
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

    if (data.decision === "deny") {
      return jsonResponse(
        {
          redirectTo: createOAuthErrorCallbackUrl(
            context,
            "access_denied",
          ),
        },
        200,
      );
    }

    const isProduction = process.env.NODE_ENV === "production";
    const sessionToken = request.cookies.get(
      isProduction ? "__Host-knock_session" : "knock_session",
    )?.value;

    if (!sessionToken) {
      return jsonResponse(
        { error: "Your session has expired. Please sign in again." },
        401,
      );
    }

    const session = await validateSession(
      sessionToken,
      context.environmentId,
    );

    if (!session) {
      return jsonResponse(
        { error: "Your session has expired. Please sign in again." },
        401,
      );
    }

    if (isEmailVerificationRequired(session.user.email, session.user.emailVerifiedAt)) {
      return jsonResponse(
        {
          error: "Verify your email address before continuing.",
          code: "EMAIL_VERIFICATION_REQUIRED",
        },
        403,
      );
    }

    const authorization = await createAuthorizationCode({
      environmentId: context.environmentId,
      userId: session.userId,
      sessionId: session.id,
      redirectUri: context.redirectUri,
      codeChallenge: context.codeChallenge,
      scopes: context.scopes,
    });

    return jsonResponse(
      {
        redirectTo: createOAuthCallbackUrl(
          context,
          authorization.code,
        ),
      },
      200,
    );
  } catch (error) {
    if (error instanceof HostedOAuthRequestError) {
      return jsonResponse(
        { error: "This authorization request is invalid or expired." },
        400,
      );
    }

    if (error instanceof AuthorizationCodeError) {
      const status =
        error.code === "FORBIDDEN" ? 403 :
        error.code === "NOT_FOUND" ? 404 : 400;

      return jsonResponse(
        { error: "Unable to complete this authorization request." },
        status,
      );
    }

    console.error("[Knock OAuth consent]", error);

    return jsonResponse(
      { error: "Unable to complete authorization. Please try again." },
      500,
    );
  }
}