import { NextRequest, NextResponse } from "next/server";
import {
  deleteWebhookEndpoint,
  updateWebhookEndpoint,
  WebhookEndpointError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformBodyErrorResponse,
  platformJsonError,
  readPlatformJsonBody,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string; endpointId: string }>;
};

function webhookErrorResponse(error: unknown) {
  if (!(error instanceof WebhookEndpointError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400 :
    error.code === "FORBIDDEN" ? 403 :
    error.code === "CONFIGURATION" ? 503 : 404;

  return platformJsonError(error.message, status);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const body = await readPlatformJsonBody(request);
    if (!isRecord(body) ||
        Object.keys(body).length === 0 ||
        Object.keys(body).some((key) => key !== "url" && key !== "enabled") ||
        (body.url !== undefined && typeof body.url !== "string") ||
        (body.enabled !== undefined && typeof body.enabled !== "boolean")) {
      return platformJsonError("Invalid webhook endpoint update.", 400);
    }

    const { environmentId, endpointId } = await context.params;
    const result = await updateWebhookEndpoint({
      userId: user.id,
      environmentId,
      endpointId,
      ...(body.url === undefined ? {} : { url: body.url }),
      ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
    });

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    const bodyResponse = platformBodyErrorResponse(error);
    if (bodyResponse) return bodyResponse;

    const response = webhookErrorResponse(error);
    if (response) return response;

    console.error("Webhook endpoint update failed.");
    return platformJsonError("Unable to update webhook endpoint.", 500);
  }
}

export async function DELETE(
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
    const result = await deleteWebhookEndpoint({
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
    const response = webhookErrorResponse(error);
    if (response) return response;

    console.error("Webhook endpoint deletion failed.");
    return platformJsonError("Unable to delete webhook endpoint.", 500);
  }
}