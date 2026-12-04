import { NextRequest } from "next/server";
import { revokeOrganizationScimToken } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string; tokenId: string }>;
};

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const { organizationId, tokenId } = await context.params;
    const result = await revokeOrganizationScimToken({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      tokenId,
    });

    return securityJson({ success: true, ...result });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
