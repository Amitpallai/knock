import { NextRequest, NextResponse } from "next/server";
import {
  revokeOtherUserSessions,
} from "@knock/auth-server";

import {
  authenticateCustomerSession,
} from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const revokedCount = await revokeOtherUserSessions({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      currentSessionId: auth.session.id,
    });

    return securityJson({
      success: true,
      revokedCount,
      currentSessionPreserved: true,
      message: "All other active sessions have been revoked.",
    });
  } catch (error) {
    console.error("[Knock revoke other sessions]", error);

    return securityJson(
      { error: "Unable to revoke other sessions." },
      500,
    );
  }
}
