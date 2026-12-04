import { NextRequest } from "next/server";
import { PasskeyError, removeUserPasskey } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ passkeyId: string }> },
) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const { passkeyId } = await context.params;

    if (!passkeyId || passkeyId.length > 128) {
      return securityJson({ error: "Invalid passkey ID." }, 400);
    }

    const removed = await removeUserPasskey({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      passkeyId,
    });

    if (!removed) {
      return securityJson({ error: "Passkey not found." }, 404);
    }

    return securityJson({ success: true });
  } catch (error) {
    if (error instanceof PasskeyError) {
      return securityJson({ error: error.message, code: error.code }, 400);
    }

    console.error("[Knock passkey DELETE]", error);
    return securityJson({ error: "Unable to remove this passkey." }, 500);
  }
}
