import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readLimitedRequestText } from "@/lib/read-limited-request-text";

import {
  createSession,
  verifyMfaChallenge,
  MfaError,
} from "@knock/auth-server";

import {
  validateHostedOAuthRequest,
  HostedOAuthRequestError,
} from "@/lib/hosted-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4 * 1024;

const schema = z.object({
  challengeToken: z.string().min(40).max(64).optional(),
  code: z.string().min(1).max(128),
}).strict();

const storedContextSchema = z.object({
  environmentId: z.string().min(1).max(200),
  environmentName: z.string().min(1).max(200),
  applicationName: z.string().min(1).max(200),
  redirectUri: z.string().min(1).max(2048),
  state: z.string().min(1).max(512),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  scopes: z.array(z.string().min(1).max(100)).max(30),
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
        { error: "Cross-origin MFA requests are not allowed." },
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
      return jsonResponse({ error: "Invalid MFA verification request." }, 400);
    }

    const isProduction = process.env.NODE_ENV === "production";
    const challengeToken =
      parsed.data.challengeToken ??
      request.cookies.get(
        isProduction
          ? "__Host-knock_mfa_challenge"
          : "knock_mfa_challenge",
      )?.value;

    if (!challengeToken) {
      return jsonResponse(
        { error: "The MFA challenge is invalid or expired." },
        400,
      );
    }

    const verified = await verifyMfaChallenge({
      challengeToken,
      code: parsed.data.code,
    });

    const stored = storedContextSchema.safeParse(verified.context);

    if (!stored.success) {
      console.error("[Knock MFA] Stored OAuth context is invalid.");
      return jsonResponse(
        { error: "The authorization request has expired. Please sign in again." },
        400,
      );
    }

    if (verified.environmentId !== stored.data.environmentId) {
      console.error("[Knock MFA] Challenge environment mismatch.");
      return jsonResponse(
        { error: "The authorization request is invalid. Please sign in again." },
        400,
      );
    }
    // Revalidate the callback URI against the application's current allowlist.
    const context = await validateHostedOAuthRequest({
      responseType: "code",
      clientId: stored.data.environmentId,
      redirectUri: stored.data.redirectUri,
      state: stored.data.state,
      codeChallenge: stored.data.codeChallenge,
      codeChallengeMethod: "S256",
      scope: stored.data.scopes.join(" "),
    });

    const session = await createSession({
      environmentId: verified.environmentId,
      userId: verified.userId,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
    });

    const response = jsonResponse(
      {
        redirectTo: `/oauth/authorize?${new URLSearchParams({
          response_type: "code",
          client_id: context.environmentId,
          redirect_uri: context.redirectUri,
          state: context.state,
          code_challenge: context.codeChallenge,
          code_challenge_method: "S256",
          ...(context.scopes.length > 0
            ? { scope: context.scopes.join(" ") }
            : {}),
        }).toString()}`,
      },
      200,
    );

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_session"
        : "knock_session",
      value: session.token,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: session.session.expiresAt,
    });

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_mfa_challenge"
        : "knock_mfa_challenge",
      value: "",
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: new Date(0),
      maxAge: 0,
    });

    return response;
  } catch (error) {
    if (error instanceof MfaError) {
      const status =
        error.code === "RATE_LIMITED" ? 429 :
        error.code === "INVALID_CODE" ? 401 :
        400;

      return jsonResponse(
        { error: error.message },
        status,
      );
    }

    if (error instanceof HostedOAuthRequestError) {
      return jsonResponse(
        { error: "The authorization request is invalid or expired. Please sign in again." },
        400,
      );
    }

    console.error("[Knock OAuth MFA verification]", error);

    return jsonResponse(
      { error: "Unable to verify your sign-in. Please try again." },
      500,
    );
  }
}
