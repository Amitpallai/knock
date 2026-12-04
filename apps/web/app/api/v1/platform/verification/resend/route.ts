import { NextRequest, NextResponse } from "next/server";
import {
  requestPlatformEmailVerification,
  validatePlatformSession,
  RateLimitExceededError,
} from "@knock/auth-server";
import { sendPlatformVerificationEmail } from "@/lib/account-security-email";
import { hasValidPlatformOrigin } from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonResponse(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

export async function POST(request: NextRequest) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return jsonResponse({ error: "Request origin is not authorized." }, 403);
    }

    const isProduction = process.env.NODE_ENV === "production";
    const cookieName = isProduction
      ? "__Host-knock_platform_session"
      : "knock_platform_session";
    const token = request.cookies.get(cookieName)?.value;

    if (!token) {
      return jsonResponse({ error: "Authentication required." }, 401);
    }

    const session = await validatePlatformSession(token);

    if (!session) {
      return jsonResponse({ error: "Authentication required." }, 401);
    }

    if (session.user.emailVerifiedAt) {
      return jsonResponse({ message: "Your email address is already verified." }, 200);
    }

    const result = await requestPlatformEmailVerification(session.user.id);

    if (result) {
      await sendPlatformVerificationEmail({
        to: result.email,
        token: result.token,
      });
    }

    return jsonResponse({
      message: "If your account requires verification, a verification email has been sent.",
    }, 200);
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return NextResponse.json(
        { error: "Too many verification requests. Please try again later." },
        {
          status: 429,
          headers: {
            "Retry-After": String(error.retryAfterSeconds),
            "Cache-Control": "no-store",
          },
        },
      );
    }

    console.error("[Knock platform verification resend]", error);
    return jsonResponse({ error: "Unable to send a verification email." }, 500);
  }
}