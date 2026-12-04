import { NextRequest, NextResponse } from "next/server";
import {
  rotateWebhookSecret,
  WebhookEndpointError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string; endpointId: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId, endpointId } = await context.params;
    const result = await rotateWebhookSecret({
      userId: user.id,
      environmentId,
      endpointId,
    });

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    if (error instanceof WebhookEndpointError) {
      const status =
        error.code === "INVALID_INPUT" ? 400 :
        error.code === "FORBIDDEN" ? 403 :
        error.code === "CONFIGURATION" ? 503 : 404;

      return platformJsonError(error.message, status);
    }

    console.error("Webhook secret rotation failed.");
    return platformJsonError("Unable to rotate webhook secret.", 500);
  }
}