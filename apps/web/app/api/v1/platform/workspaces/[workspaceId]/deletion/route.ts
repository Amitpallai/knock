import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  cancelWorkspaceDeletion,
  scheduleWorkspaceDeletion,
  WorkspaceDeletionError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
  platformBodyErrorResponse,
  readPlatformJsonBody,
} from "@/lib/platform-api";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ workspaceId: string }> };
const scheduleSchema = z
  .object({ confirmationSlug: z.string().trim().min(1).max(100) })
  .strict();

function deletionError(error: unknown) {
  const bodyError = platformBodyErrorResponse(error);
  if (bodyError) return bodyError;
  if (error instanceof WorkspaceDeletionError) {
    const status =
      error.code === "INVALID_INPUT"
        ? 400
        : error.code === "NOT_FOUND"
          ? 404
          : error.code === "FORBIDDEN"
            ? 403
            : 409;
    return platformJsonError(error.message, status);
  }
  console.error("[Knock workspace deletion]", error);
  return platformJsonError(
    "Unable to update workspace deletion schedule.",
    500,
  );
}

export async function POST(request: NextRequest, context: RouteContext) {
  if (!hasValidPlatformOrigin(request)) {
    return platformJsonError("Invalid request origin.", 403);
  }
  const user = await getPlatformUser();
  if (!user) return platformJsonError("Authentication required.", 401);

  try {
    const parsed = scheduleSchema.safeParse(
      await readPlatformJsonBody(request),
    );
    if (!parsed.success) {
      return platformJsonError(
        "Type the workspace slug to confirm deletion.",
        400,
      );
    }
    const { workspaceId } = await context.params;
    const schedule = await scheduleWorkspaceDeletion({
      userId: user.id,
      workspaceId,
      confirmationSlug: parsed.data.confirmationSlug,
    });
    return NextResponse.json(
      { schedule },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    return deletionError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  if (!hasValidPlatformOrigin(request)) {
    return platformJsonError("Invalid request origin.", 403);
  }
  const user = await getPlatformUser();
  if (!user) return platformJsonError("Authentication required.", 401);

  try {
    const { workspaceId } = await context.params;
    const schedule = await cancelWorkspaceDeletion({
      userId: user.id,
      workspaceId,
    });
    return NextResponse.json(
      { schedule },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    return deletionError(error);
  }
}
