import { NextRequest, NextResponse } from "next/server";
import { cancelWorkspaceInvitation } from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
  workspaceMemberErrorResponse,
} from "@/lib/platform-api";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    workspaceId: string;
    invitationId: string;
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

    const { workspaceId, invitationId } = await context.params;

    if (
      !workspaceId ||
      workspaceId.length > 128 ||
      !invitationId ||
      invitationId.length > 128
    ) {
      return platformJsonError("Invalid workspace or invitation ID.", 400);
    }

    await cancelWorkspaceInvitation({
      userId: user.id,
      workspaceId,
      invitationId,
    });

    return NextResponse.json(
      { message: "Workspace invitation canceled." },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          Pragma: "no-cache",
        },
      },
    );
  } catch (error) {
    const serviceError = workspaceMemberErrorResponse(error);
    if (serviceError) return serviceError;

    console.error("Workspace invitation cancellation failed.");
    return platformJsonError("Unable to cancel workspace invitation.", 500);
  }
}
