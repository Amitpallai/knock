import { NextRequest, NextResponse } from "next/server";
import {
  createWebhookEndpoint,
  listWebhookEndpoints,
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
  params: Promise<{ environmentId: string }>;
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

export async function GET(
  _request: NextRequest,
  context: RouteContext,
) {
  try {
    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId } = await context.params;
    const result = await listWebhookEndpoints({
      userId: user.id,
      environmentId,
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
    console.error("Webhook endpoint listing failed.");
    return platformJsonError("Unable to load webhook endpoints.", 500);
  }
}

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

    const body = await readPlatformJsonBody(request);
    if (!isRecord(body) ||
        Object.keys(body).some((key) => key !== "url") ||
        typeof body.url !== "string") {
      return platformJsonError("A URL string is required.", 400);
    }

    const { environmentId } = await context.params;
    const result = await createWebhookEndpoint({
      userId: user.id,
      environmentId,
      url: body.url,
    });

    return NextResponse.json(result, {
      status: 201,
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

    console.error("Webhook endpoint creation failed.");
    return platformJsonError("Unable to create webhook endpoint.", 500);
  }
}