import { NextRequest } from "next/server";
import {
  AuthorizationCodeError,
  deleteOAuthRedirectUri,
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
    redirectUriId: string;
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

    const { environmentId, redirectUriId } =
      await context.params;

    const result = await deleteOAuthRedirectUri({
      userId: user.id,
      environmentId,
      redirectUriId,
    });

    if (!result.deleted) {
      return platformJsonError(
        "Redirect URI not found.",
        404,
      );
    }

    return Response.json(result, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    if (error instanceof AuthorizationCodeError) {
      const status =
        error.code === "INVALID_INPUT"
          ? 400
          : error.code === "FORBIDDEN"
            ? 403
            : 404;

      return platformJsonError(error.message, status);
    }

    console.error("OAuth redirect URI deletion failed.");
    return platformJsonError(
      "Unable to delete redirect URI.",
      500,
    );
  }
}