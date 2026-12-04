import { NextRequest, NextResponse } from "next/server";
import {
  listUserSessions,
} from "@knock/auth-server";

import {
  authenticateCustomerSession,
} from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticateCustomerSession(request, false);

    if ("response" in auth) {
      return auth.response;
    }

    const sessions = await listUserSessions(
      auth.environmentId,
      auth.session.userId,
    );

    return securityJson({
      sessions: sessions.map((session) => ({
        ...session,
        isCurrent: session.id === auth.session.id,
      })),
    });
  } catch (error) {
    console.error("[Knock sessions GET]", error);

    return securityJson(
      { error: "Unable to retrieve your sessions." },
      500,
    );
  }
}
