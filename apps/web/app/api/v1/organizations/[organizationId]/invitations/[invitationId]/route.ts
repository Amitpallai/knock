import { NextRequest } from "next/server";
import { cancelOrganizationInvitation } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string; invitationId: string }>;
};

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const { organizationId, invitationId } = await context.params;

    const result = await cancelOrganizationInvitation({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      invitationId,
    });

    return securityJson({ success: true, invitation: result });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}