import { NextRequest, NextResponse } from "next/server";
import {
  deleteDomain,
  DeleteDomainError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

function hasValidOrigin(request: NextRequest): boolean {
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

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: NO_STORE_HEADERS,
    },
  );
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ domainId: string }> },
) {
  try {
    if (!hasValidOrigin(request)) {
      return jsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();

    if (!user) {
      return jsonError("Authentication required.", 401);
    }

    const { domainId } = await context.params;

    const result = await deleteDomain({
      userId: user.id,
      domainId,
    });

    return NextResponse.json(
      { success: true, ...result },
      {
        status: 200,
        headers: NO_STORE_HEADERS,
      },
    );
  } catch (error) {
    if (error instanceof DeleteDomainError) {
      const statusByCode = {
        INVALID_INPUT: 400,
        NOT_FOUND: 404,
        FORBIDDEN: 403,
      } as const;

      return jsonError(error.message, statusByCode[error.code]);
    }

    console.error("Domain deletion failed.");

    return jsonError("Unable to delete domain.", 500);
  }
}