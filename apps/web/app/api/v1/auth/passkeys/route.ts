import { NextRequest } from "next/server";
import { listUserPasskeys } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, false);

    if ("response" in auth) {
      return auth.response;
    }

    const passkeys = await listUserPasskeys(
      auth.environmentId,
      auth.session.userId,
    );

    return securityJson({ passkeys });
  } catch (error) {
    console.error("[Knock passkeys GET]", error);
    return securityJson({ error: "Unable to retrieve your passkeys." }, 500);
  }
}
