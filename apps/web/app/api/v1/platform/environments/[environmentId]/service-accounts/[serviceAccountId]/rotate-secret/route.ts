import { NextRequest } from "next/server";
import {
  ServiceAccountError,
  rotateServiceAccountSecret,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    environmentId: string;
    serviceAccountId: string;
  }>;
};

const noStoreHeaders = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

function serviceAccountErrorResponse(error: unknown) {
  if (!(error instanceof ServiceAccountError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400
    : error.code === "FORBIDDEN" ? 403
    : error.code === "INVALID_CREDENTIALS" ? 401
    : 404;

  return platformJsonError(error.message, status);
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

    const { environmentId, serviceAccountId } = await context.params;

    const result = await rotateServiceAccountSecret({
      userId: user.id,
      environmentId,
      serviceAccountId,
    });

    return Response.json(result, { headers: noStoreHeaders });
  } catch (error) {
    const response = serviceAccountErrorResponse(error);
    if (response) return response;

    console.error("Service account secret rotation failed.");
    return platformJsonError("Unable to rotate service account secret.", 500);
  }
}