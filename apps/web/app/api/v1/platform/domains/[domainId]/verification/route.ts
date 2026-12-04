import { NextRequest, NextResponse } from "next/server";
import {
  requestDomainVerification,
  RequestDomainVerificationError,
  RateLimitExceededError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";

function hasValidOrigin(request: NextRequest) {
  const configuredOrigin =
    process.env.AUTHFORGE_DASHBOARD_ORIGIN ??
    process.env.Knock_DASHBOARD_ORIGIN;
  const requestOrigin = request.headers.get("origin");

  if (!configuredOrigin || !requestOrigin) {
    return false;
  }

  try {
    return new URL(requestOrigin).origin === new URL(configuredOrigin).origin;
  } catch {
    return false;
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ domainId: string }> },
) {
  try {
    if (!hasValidOrigin(request)) {
      return NextResponse.json(
        { error: "Invalid request origin." },
        { status: 403 },
      );
    }

    const user = await getPlatformUser();

    if (!user) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    const { domainId } = await context.params;

    const challenge = await requestDomainVerification({
      userId: user.id,
      domainId,
    });

    return NextResponse.json(
      { success: true, challenge },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "Pragma": "no-cache",
        },
      },
    );
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return NextResponse.json(
        {
          error: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(error.retryAfterSeconds),
            "Cache-Control": "no-store",
            "Pragma": "no-cache",
          },
        },
      );
    }

    if (error instanceof RequestDomainVerificationError) {
      const statusByCode = {
        INVALID_INPUT: 400,
        NOT_FOUND: 404,
        FORBIDDEN: 403,
        ALREADY_VERIFIED: 409,
        COOLDOWN: 409,
      } as const;

      return NextResponse.json(
        {
          error: error.message,
          ...(error.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: error.retryAfterSeconds }
            : {}),
        },
        {
          status: statusByCode[error.code],
          headers: {
            "Cache-Control": "no-store",
            "Pragma": "no-cache",
            ...(error.retryAfterSeconds !== undefined
              ? { "Retry-After": String(error.retryAfterSeconds) }
              : {}),
          },
        },
      );
    }

    console.error("Domain verification request failed.");

    return NextResponse.json(
      { error: "Unable to request domain verification." },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store",
          "Pragma": "no-cache",
        },
      },
    );
  }
}