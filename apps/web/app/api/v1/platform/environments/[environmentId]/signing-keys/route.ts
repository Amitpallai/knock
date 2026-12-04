import { NextRequest, NextResponse } from "next/server";
import {
  SigningKeyError,
  createSigningKey,
  listSigningKeys,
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

function signingKeyErrorResponse(error: unknown) {
  if (!(error instanceof SigningKeyError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400 :
    error.code === "FORBIDDEN" ? 403 :
    error.code === "CONFIGURATION" ? 503 : 404;

  return platformJsonError(error.message, status);
}

export async function GET(
  _request: NextRequest,
  context: RouteContext,
) {
  try {
    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId } = await context.params;
    const result = await listSigningKeys({ userId: user.id, environmentId });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" },
    });
  } catch (error) {
    const response = signingKeyErrorResponse(error);
    if (response) return response;
    console.error("Signing-key listing failed.");
    return platformJsonError("Unable to load signing keys.", 500);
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

    const { environmentId } = await context.params;
    const result = await createSigningKey({ userId: user.id, environmentId });

    return NextResponse.json(result, {
      status: 201,
      headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" },
    });
  } catch (error) {
    const response = signingKeyErrorResponse(error);
    if (response) return response;
    console.error("Signing-key creation failed.");
    return platformJsonError("Unable to create signing key.", 500);
  }
}