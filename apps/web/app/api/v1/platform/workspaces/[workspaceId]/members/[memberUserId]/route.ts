import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  removeWorkspaceMember,
  updateWorkspaceMemberRole,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformBodyErrorResponse,
  platformJsonError,
  readPlatformJsonBody,
  workspaceMemberErrorResponse,
} from "@/lib/platform-api";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{
    workspaceId: string;
    memberUserId: string;
  }>;
};

const roleSchema = z
  .object({
    role: z.enum(["ADMIN", "DEVELOPER", "BILLING", "VIEWER"]),
  })
  .strict();

export async function PATCH(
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

    const { workspaceId, memberUserId } = await context.params;

    if (
      !workspaceId ||
      workspaceId.length > 128 ||
      !memberUserId ||
      memberUserId.length > 128
    ) {
      return platformJsonError("Invalid workspace or member ID.", 400);
    }

    const body = await readPlatformJsonBody(request);
    const parsed = roleSchema.safeParse(body);

    if (!parsed.success) {
      return platformJsonError("Invalid member role.", 400);
    }

    const member = await updateWorkspaceMemberRole({
      userId: user.id,
      workspaceId,
      memberUserId,
      role: parsed.data.role,
    });

    return NextResponse.json(
      { member },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          Pragma: "no-cache",
        },
      },
    );
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;

    const serviceError = workspaceMemberErrorResponse(error);
    if (serviceError) return serviceError;

    console.error("Workspace member role update failed.");
    return platformJsonError("Unable to update workspace member.", 500);
  }
}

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

    const { workspaceId, memberUserId } = await context.params;

    if (
      !workspaceId ||
      workspaceId.length > 128 ||
      !memberUserId ||
      memberUserId.length > 128
    ) {
      return platformJsonError("Invalid workspace or member ID.", 400);
    }

    await removeWorkspaceMember({
      userId: user.id,
      workspaceId,
      memberUserId,
    });

    return NextResponse.json(
      { message: "Workspace member removed." },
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

    console.error("Workspace member removal failed.");
    return platformJsonError("Unable to remove workspace member.", 500);
  }
}
