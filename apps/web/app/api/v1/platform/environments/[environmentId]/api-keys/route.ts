import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  ApiKeyError,
  createApiKey,
  listApiKeys,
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

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  expiresAt: z.string().datetime().nullable().optional(),
}).strict();

function apiKeyErrorResponse(error: unknown) {
  if (!(error instanceof ApiKeyError)) return null;

  const status =
    error.code === "INVALID_INPUT"
      ? 400
      : error.code === "FORBIDDEN"
        ? 403
        : 404;

  return platformJsonError(error.message, status);
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const { environmentId } = await context.params;

    const result = await listApiKeys({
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
    const response = apiKeyErrorResponse(error);
    if (response) return response;

    console.error("API key listing failed.");
    return platformJsonError("Unable to load API keys.", 500);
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

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const body = await readPlatformJsonBody(request);
    const parsed = createSchema.safeParse(body);

    if (!parsed.success) {
      return platformJsonError("Invalid API key details.", 400);
    }

    const { environmentId } = await context.params;

    const result = await createApiKey({
      userId: user.id,
      environmentId,
      name: parsed.data.name,
      expiresAt: parsed.data.expiresAt,
    });

    return NextResponse.json(result, {
      status: 201,
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;

    const response = apiKeyErrorResponse(error);
    if (response) return response;

    console.error("API key creation failed.");
    return platformJsonError("Unable to create API key.", 500);
  }
}