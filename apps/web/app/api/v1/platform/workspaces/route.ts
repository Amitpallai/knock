import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createWorkspace,
  WorkspaceCreationError,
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

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80),
}).strict();

export async function POST(request: NextRequest) {
  if (!hasValidPlatformOrigin(request)) {
    return platformJsonError("Invalid request origin.", 403);
  }

  try {
    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const body = await readPlatformJsonBody(request);
    const parsed = createWorkspaceSchema.safeParse(body);

    if (!parsed.success) {
      return platformJsonError(
        "Provide a workspace name between 2 and 80 characters.",
        400,
      );
    }

    const workspace = await createWorkspace({
      userId: user.id,
      name: parsed.data.name,
    });

    return NextResponse.json(
      { workspace },
      {
        status: 201,
        headers: PLATFORM_NO_STORE_HEADERS,
      },
    );
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;

    if (error instanceof WorkspaceCreationError) {
      return platformJsonError(
        error.message,
        error.code === "INVALID_INPUT" ? 400 : 409,
      );
    }

    console.error("Workspace creation failed.");
    return platformJsonError("Unable to create workspace.", 500);
  }
}
