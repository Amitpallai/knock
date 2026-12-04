import { isEmailVerificationRequired } from "@/lib/email-verification";
import { NextRequest, NextResponse } from "next/server";

import {
  issueAccessToken,
  validateSession,
  resolvePublicEnvironment,
  PublicEnvironmentResolutionError,
  AccessTokenError,
} from "@knock/auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

    if (!origin) {
      return jsonResponse(
        { error: "A valid application origin is required." },
        403,
      );
    }

    let environment;

    try {
      environment = await resolvePublicEnvironment(origin);
    } catch (error) {
      if (error instanceof PublicEnvironmentResolutionError) {
        return jsonResponse(
          { error: "Application origin is not authorized." },
          403,
        );
      }

      throw error;
    }

    const isProduction = process.env.NODE_ENV === "production";

    const sessionToken = request.cookies.get(
      isProduction
        ? "__Host-knock_session"
        : "knock_session",
    )?.value;

    if (!sessionToken) {
      return jsonResponse(
        { error: "Authentication is required." },
        401,
      );
    }

    const session = await validateSession(
      sessionToken,
      environment.environmentId,
    );

    if (!session) {
      return jsonResponse(
        { error: "Session is invalid or expired." },
        401,
      );
    }

    if (isEmailVerificationRequired(session.user.email, session.user.emailVerifiedAt)) {
      return jsonResponse(
        {
          error: "Email verification is required before issuing access tokens.",
          code: "EMAIL_VERIFICATION_REQUIRED",
        },
        403,
      );
    }

    const result = await issueAccessToken({
      environmentId: session.environmentId,
      userId: session.userId,
      sessionId: session.id,
      sessionExpiresAt: session.expiresAt,
    });

    return jsonResponse(
      {
        accessToken: result.accessToken,
        tokenType: result.tokenType,
        expiresIn: result.expiresIn,
        expiresAt: result.expiresAt,
      },
      200,
    );
  } catch (error) {
    if (error instanceof AccessTokenError) {
      if (error.code === "SIGNING_KEY_NOT_FOUND") {
        return jsonResponse(
          { error: "Access-token signing is not configured for this environment." },
          503,
        );
      }

      console.error("[Knock token]", error.code);

      return jsonResponse(
        { error: "Unable to issue an access token." },
        500,
      );
    }

    console.error("[Knock token]", error);

    return jsonResponse(
      { error: "An unexpected authentication error occurred." },
      500,
    );
  }
}