import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  signInPlatform,
  PlatformAuthenticationError,
} from "@knock/auth-server";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16 * 1024;

const signInSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(1024),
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

function isAuthorizedOrigin(request: NextRequest): boolean {
  const configuredOrigin =
    process.env.AUTHFORGE_DASHBOARD_ORIGIN ??
    process.env.Knock_DASHBOARD_ORIGIN;

  if (!configuredOrigin) return false;

  try {
    const expected = new URL(configuredOrigin);
    const supplied = request.headers.get("origin");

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

    if (!supplied) return false;

    return new URL(supplied).origin === expected.origin &&
      supplied === expected.origin;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  try {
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

    if (!isAuthorizedOrigin(request)) {
      return jsonResponse(
        { error: "Request origin is not authorized." },
        403,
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

    const parsed = signInSchema.safeParse(body);

    if (!parsed.success) {
      return jsonResponse(
        { error: "Invalid sign-in details." },
        400,
      );
    }

    const userAgent = request.headers
      .get("user-agent")
      ?.slice(0, 512);

    // Do not trust forwarded IP headers until trusted proxy
    // configuration has been implemented.
    const result = await signInPlatform({
      email: parsed.data.email,
      password: parsed.data.password,
      userAgent: userAgent || undefined,
    });

    const isProduction = process.env.NODE_ENV === "production";

    const response = jsonResponse(
      {
        user: result.user,
        emailVerificationRequired: false,
        session: {
          expiresAt: result.session.session.expiresAt,
        },
      },
      200,
    );

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_platform_session"
        : "knock_platform_session",
      value: result.session.token,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: result.session.session.expiresAt,
    });

    return response;
  } catch (error) {
    if (error instanceof PlatformAuthenticationError) {
      return jsonResponse(
        { error: "Invalid email or password." },
        401,
      );
    }

    if (error instanceof Error && error.message === "RATE_LIMITED") {
      return NextResponse.json(
        { error: "Too many sign-in attempts. Please try again later." },
        {
          status: 429,
          headers: {
            "Retry-After": "900",
            "Cache-Control": "no-store",
          },
        },
      );
    }

    console.error("[Knock platform sign-in]", error);

    return jsonResponse(
      { error: "An unexpected authentication error occurred." },
      500,
    );
  }
}
