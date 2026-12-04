import { NextRequest } from "next/server";
import { z } from "zod";
import {
  removeOrganizationMember,
  updateOrganizationMemberRole,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string; memberUserId: string }>;
};

const roleSchema = z.object({
  role: z.enum(["ADMIN", "MEMBER"]),
}).strict();

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, roleSchema);
    if ("response" in body) return body.response;

    const { organizationId, memberUserId } = await context.params;
    const member = await updateOrganizationMemberRole({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      memberUserId,
      role: body.data.role,
    });

    return securityJson({ success: true, member });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const { organizationId, memberUserId } = await context.params;
    const member = await removeOrganizationMember({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      memberUserId,
    });

    return securityJson({ success: true, member });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
