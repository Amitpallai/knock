import { NextRequest, NextResponse } from "next/server";
import {
  CustomerUserManagementError,
  getCustomerUserActivity,
} from "@knock/auth-server";
import {
  platformJsonError,
  PLATFORM_NO_STORE_HEADERS,
} from "@/lib/platform-api";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string; userId: string }>;
};

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId, userId: targetUserId } = await context.params;
    const result = await getCustomerUserActivity({
      actorPlatformUserId: user.id,
      environmentId,
      targetUserId,
    });

    return NextResponse.json(result, { headers: PLATFORM_NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof CustomerUserManagementError) {
      const status =
        error.code === "INVALID_INPUT" ? 400
        : error.code === "FORBIDDEN" ? 403
        : error.code === "NOT_FOUND" ? 404
        : 409;
      return platformJsonError(error.message, status);
    }

    console.error("Customer user activity lookup failed.");
    return platformJsonError("Unable to load customer user activity.", 500);
  }
}
