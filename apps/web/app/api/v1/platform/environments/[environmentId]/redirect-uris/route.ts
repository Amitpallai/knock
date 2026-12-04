import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthorizationCodeError,
  listOAuthRedirectUris,
  registerOAuthRedirectUri,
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
  uri: z.string().trim().min(1).max(2048),
}).strict();

function oauthErrorResponse(error: unknown) {
  if (!(error instanceof AuthorizationCodeError)) {
    return null;
  }

  const status =
    error.code === "INVALID_INPUT"
      ? 400
      : error.code === "FORBIDDEN"
        ? 403
        : error.code === "NOT_FOUND"
          ? 404
          : 400;

  return platformJsonError(error.message, status);
}

export async function GET(
  _request: NextRequest,
  context: RouteContext,
) {
  try {
    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const { environmentId } = await context.params;

    const result = await listOAuthRedirectUris({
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
    const response = oauthErrorResponse(error);
    if (response) return response;

    console.error("OAuth redirect URI listing failed.");
    return platformJsonError(
      "Unable to load redirect URIs.",
      500,
    );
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
      return platformJsonError(
        "Invalid redirect URI details.",
        400,
      );
    }

    const { environmentId } = await context.params;

    const result = await registerOAuthRedirectUri({
      userId: user.id,
      environmentId,
      uri: parsed.data.uri,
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

    const response = oauthErrorResponse(error);
    if (response) return response;

    console.error("OAuth redirect URI creation failed.");
    return platformJsonError(
      "Unable to register redirect URI.",
      500,
    );
  }
}