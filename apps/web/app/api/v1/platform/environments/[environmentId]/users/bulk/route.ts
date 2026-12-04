import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  bulkSetCustomerUsersDisabledState,
  CustomerUserManagementError,
} from "@knock/auth-server";
import {
  hasValidPlatformOrigin,
  platformBodyErrorResponse,
  platformJsonError,
  PLATFORM_NO_STORE_HEADERS,
  readPlatformJsonBody,
} from "@/lib/platform-api";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string }>;
};

const schema = z.object({
  userIds: z.array(z.string().trim().min(1).max(128)).min(1).max(100),
  disabled: z.boolean(),
}).strict();

function errorResponse(error: unknown) {
  if (!(error instanceof CustomerUserManagementError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400
    : error.code === "FORBIDDEN" ? 403
    : error.code === "NOT_FOUND" ? 404
    : 409;

  return platformJsonError(error.message, status);
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const body = await readPlatformJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return platformJsonError("Invalid bulk customer account update.", 400);
    }

    const { environmentId } = await context.params;
    const result = await bulkSetCustomerUsersDisabledState({
      actorPlatformUserId: user.id,
      environmentId,
      targetUserIds: parsed.data.userIds,
      disabled: parsed.data.disabled,
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json(result, { headers: PLATFORM_NO_STORE_HEADERS });
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;
    const response = errorResponse(error);
    if (response) return response;

    console.error("Bulk customer account update failed.");
    return platformJsonError("Unable to update customer accounts.", 500);
  }
}
