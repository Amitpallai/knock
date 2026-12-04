import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  renameWorkspace,
  RenameWorkspaceError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
  PLATFORM_NO_STORE_HEADERS,
  platformBodyErrorResponse,
  readPlatformJsonBody,
} from "@/lib/platform-api";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ workspaceId: string }>;
};

const renameWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80),
}).strict();

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
) {
  if (!hasValidPlatformOrigin(request)) {
    return platformJsonError("Invalid request origin.", 403);
  }

  try {
    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const body = await readPlatformJsonBody(request);
    const parsed = renameWorkspaceSchema.safeParse(body);

    if (!parsed.success) {
      return platformJsonError(
        "Provide a workspace name between 2 and 80 characters.",
        400,
      );
    }

    const { workspaceId } = await context.params;

    const workspace = await renameWorkspace({
      userId: user.id,
      workspaceId,
      name: parsed.data.name,
    });

    return NextResponse.json(
      { workspace },
      {
        status: 200,
        headers: PLATFORM_NO_STORE_HEADERS,
      },
    );
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;

    if (error instanceof RenameWorkspaceError) {
      const status =
        error.code === "INVALID_INPUT"
          ? 400
          : error.code === "NOT_FOUND"
            ? 404
            : 403;

      return platformJsonError(error.message, status);
    }

    console.error("Workspace rename failed.");
    return platformJsonError("Unable to rename workspace.", 500);
  }
}
