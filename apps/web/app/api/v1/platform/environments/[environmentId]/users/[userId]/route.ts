import { NextRequest, NextResponse } from "next/server";
import {
  CustomerUserManagementError,
  getCustomerUserDetails,
  scheduleCustomerUserDeletion,
  updateCustomerUserProfile,
  UserDirectoryError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformBodyErrorResponse,
  platformJsonError,
  PLATFORM_NO_STORE_HEADERS,
  readPlatformJsonBody,
} from "@/lib/platform-api";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string; userId: string }>;
};

const profileSchema = z.object({
  firstName: z.string().max(100).nullable().optional(),
  lastName: z.string().max(100).nullable().optional(),
  username: z.string().max(30).nullable().optional(),
  imageUrl: z.string().max(2048).nullable().optional(),
}).strict();

function errorResponse(error: unknown) {
  if (error instanceof UserDirectoryError) {
    const status =
      error.code === "INVALID_INPUT" ? 400
      : error.code === "FORBIDDEN" ? 403
      : 404;
    return platformJsonError(error.message, status);
  }

  if (error instanceof CustomerUserManagementError) {
    const status =
      error.code === "INVALID_INPUT" ? 400
      : error.code === "FORBIDDEN" ? 403
      : error.code === "NOT_FOUND" ? 404
      : error.code === "EXPORT_LIMIT" ? 413
      : 409;
    return platformJsonError(error.message, status);
  }

  return null;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const { environmentId, userId: targetUserId } = await context.params;

    const result = await getCustomerUserDetails({
      userId: user.id,
      environmentId,
      targetUserId,
    });

    return NextResponse.json(result, { headers: PLATFORM_NO_STORE_HEADERS });
  } catch (error) {
    const response = errorResponse(error);
    if (response) return response;

    console.error("Customer user details lookup failed.");
    return platformJsonError("Unable to load customer user details.", 500);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const body = await readPlatformJsonBody(request);
    const parsed = profileSchema.safeParse(body);
    if (!parsed.success) {
      return platformJsonError("Invalid customer profile update.", 400);
    }
    if (Object.keys(parsed.data).length === 0) {
      return platformJsonError("Invalid customer profile update.", 400);
    }

    const { environmentId, userId: targetUserId } = await context.params;
    const result = await updateCustomerUserProfile({
      actorPlatformUserId: user.id,
      environmentId,
      targetUserId,
      profile: parsed.data,
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json(result, { headers: PLATFORM_NO_STORE_HEADERS });
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;
    const response = errorResponse(error);
    if (response) return response;

    console.error("Customer profile update failed.");
    return platformJsonError("Unable to update customer profile.", 500);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId, userId: targetUserId } = await context.params;
    const result = await scheduleCustomerUserDeletion({
      actorPlatformUserId: user.id,
      environmentId,
      targetUserId,
      userAgent: request.headers.get("user-agent"),
    });
    return NextResponse.json(result, { headers: PLATFORM_NO_STORE_HEADERS });
  } catch (error) {
    const response = errorResponse(error);
    if (response) return response;

    console.error("Customer account deletion scheduling failed.");
    return platformJsonError("Unable to delete customer account.", 500);
  }
}
