import { NextRequest } from "next/server";
import {
  listLinkedSocialAccounts,
  SocialAccountLinkingError,
} from "@knock/auth-server";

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

    const accounts = await listLinkedSocialAccounts({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
    });

    return securityJson({ accounts });
  } catch (error) {
    if (error instanceof SocialAccountLinkingError) {
      return securityJson(
        { error: error.message, code: error.code },
        error.code === "USER_NOT_FOUND" ? 404 : 400,
      );
    }

    console.error("[Knock social accounts]", error);
    return securityJson(
      { error: "Unable to retrieve linked accounts." },
      500,
    );
  }
}