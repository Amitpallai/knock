import { NextRequest } from "next/server";
import {
  revokeUserSession,
} from "@knock/auth-server";

import {
  authenticateCustomerSession,
  clearCustomerSessionCookie,
} from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const { sessionId } = await context.params;

    if (
      typeof sessionId !== "string" ||
      sessionId.length < 1 ||
      sessionId.length > 128
    ) {
      return securityJson(
        { error: "Invalid session ID." },
        400,
      );
    }

    const revoked = await revokeUserSession({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      sessionId,
    });

    if (!revoked) {
      return securityJson(
        { error: "Active session not found." },
        404,
      );
    }

    const response = securityJson({
      success: true,
      currentSessionRevoked: sessionId === auth.session.id,
      message: "Session revoked successfully.",
    });

    if (sessionId === auth.session.id) {
      return clearCustomerSessionCookie(
        response,
        auth.cookieName,
        auth.isProduction,
      );
    }

    return response;
  } catch (error) {
    console.error("[Knock session DELETE]", error);

    return securityJson(
      { error: "Unable to revoke this session." },
      500,
    );
  }
}
