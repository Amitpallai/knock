import { NextRequest, NextResponse } from "next/server";
import { revokePlatformSession } from "@knock/auth-server";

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

function isAuthorizedOrigin(request: NextRequest): boolean {
  const configuredOrigin =
    process.env.AUTHFORGE_DASHBOARD_ORIGIN ??
    process.env.Knock_DASHBOARD_ORIGIN;
  const suppliedOrigin = request.headers.get("origin");

  if (!configuredOrigin || !suppliedOrigin) return false;

  try {
    const expected = new URL(configuredOrigin);

    if (
      expected.origin !== configuredOrigin ||
      expected.pathname !== "/" ||
      expected.search ||
      expected.hash ||
      expected.username ||
      expected.password
    ) {
      return false;
    }

    return suppliedOrigin === expected.origin;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  if (!isAuthorizedOrigin(request)) {
    return jsonResponse(
      { error: "Request origin is not authorized." },
      403,
    );
  }

  const isProduction = process.env.NODE_ENV === "production";

  const cookieName = isProduction
    ? "__Host-knock_platform_session"
    : "knock_platform_session";

  const token = request.cookies.get(cookieName)?.value;

  try {
    if (token) {
      await revokePlatformSession(token);
    }

    const response = jsonResponse(
      { success: true },
      200,
    );

    response.cookies.set({
      name: cookieName,
      value: "",
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });

    return response;
  } catch (error) {
    console.error("[Knock platform sign-out]", error);

    return jsonResponse(
      { error: "Unable to sign out." },
      500,
    );
  }
}
