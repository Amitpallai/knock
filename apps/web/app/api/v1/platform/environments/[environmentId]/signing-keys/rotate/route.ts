import { NextRequest, NextResponse } from "next/server";
import {
  SigningKeyError,
  rotateSigningKey,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string }>;
};

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId } = await context.params;
    const result = await rotateSigningKey({ userId: user.id, environmentId });

    return NextResponse.json(result, {
      status: 201,
      headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" },
    });
  } catch (error) {
    if (error instanceof SigningKeyError) {
      const status =
        error.code === "INVALID_INPUT" ? 400 :
        error.code === "FORBIDDEN" ? 403 :
        error.code === "CONFIGURATION" ? 503 : 404;
      return platformJsonError(error.message, status);
    }
    console.error("Signing-key rotation failed.");
    return platformJsonError("Unable to rotate signing key.", 500);
  }
}