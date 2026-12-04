import { NextRequest, NextResponse } from "next/server";
import {
  listWorkspaceMembers,
  WorkspaceMemberError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
} from "@/lib/platform-api";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ workspaceId: string }>;
};

export async function GET(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const { workspaceId } = await context.params;

    if (!workspaceId || workspaceId.length > 128) {
      return platformJsonError("Invalid workspace ID.", 400);
    }

    const result = await listWorkspaceMembers({
      userId: user.id,
      workspaceId,
    });

    return NextResponse.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    if (error instanceof WorkspaceMemberError) {
      const status =
        error.code === "INVALID_INPUT" ? 400 :
        error.code === "NOT_FOUND" ? 404 :
        403;

      return platformJsonError(error.message, status);
    }

    console.error("Workspace member listing failed.");
    return platformJsonError("Unable to load workspace members.", 500);
  }
}
