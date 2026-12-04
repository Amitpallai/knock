import { NextRequest, NextResponse } from "next/server";
import {
  SigningKeyError,
  deactivateSigningKey,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string; signingKeyId: string }>;
};

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId, signingKeyId } = await context.params;
    const result = await deactivateSigningKey({
      userId: user.id,
      environmentId,
      signingKeyId,
    });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    if (error instanceof SigningKeyError) {
      const status =
        error.code === "INVALID_INPUT" ? 400 :
        error.code === "FORBIDDEN" ? 403 :
        error.code === "CONFIGURATION" ? 503 : 404;
      return platformJsonError(error.message, status);
    }
    console.error("Signing-key deactivation failed.");
    return platformJsonError("Unable to deactivate signing key.", 500);
  }
}