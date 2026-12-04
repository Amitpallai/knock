import { NextRequest, NextResponse } from "next/server";
import { validatePlatformSession } from "@knock/auth-server";

export const runtime = "nodejs";

function jsonResponse(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
    },
  });
}

export async function GET(request: NextRequest) {
  try {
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
      return jsonResponse({ error: "Invalid or expired session." }, 401);
    }

    return jsonResponse({
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
        imageUrl: session.user.imageUrl,
      },
      session: {
        expiresAt: session.expiresAt,
      },
    }, 200);
  } catch (error) {
    console.error("[Knock platform me]", error);

    return jsonResponse(
      { error: "Unable to verify platform session." },
      500,
    );
  }
}
