import { NextRequest } from "next/server";
import {
  ApiKeyError,
  revokeApiKey,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
} from "@/lib/platform-api";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    environmentId: string;
    apiKeyId: string;
  }>;
};

export async function DELETE(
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

    const { environmentId, apiKeyId } = await context.params;

    const result = await revokeApiKey({
      userId: user.id,
      environmentId,
      apiKeyId,
    });

    return Response.json(result, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    if (error instanceof ApiKeyError) {
      const status =
        error.code === "INVALID_INPUT"
          ? 400
          : error.code === "FORBIDDEN"
            ? 403
            : 404;

      return platformJsonError(error.message, status);
    }

    console.error("API key revocation failed.");
    return platformJsonError("Unable to revoke API key.", 500);
  }
}