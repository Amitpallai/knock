import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  acceptWorkspaceInvitation,
  WorkspaceMemberError,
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

const acceptanceSchema = z
  .object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })
  .strict();

export async function POST(request: NextRequest) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError(
        "Sign in to your Knock platform account before accepting this invitation.",
        401,
      );
    }

    const body = await readPlatformJsonBody(request);
    const parsed = acceptanceSchema.safeParse(body);

    if (!parsed.success) {
      return platformJsonError("Invalid invitation token.", 400);
    }

    const result = await acceptWorkspaceInvitation({
      userId: user.id,
      token: parsed.data.token,
    });

    return NextResponse.json(
      {
        membership: result,
        message: "Workspace invitation accepted.",
      },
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

    if (error instanceof WorkspaceMemberError) {
      return platformJsonError(error.message, 400);
    }

    console.error("Workspace invitation acceptance failed.");
    return platformJsonError("Unable to accept workspace invitation.", 500);
  }
}
