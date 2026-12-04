import { NextRequest } from "next/server";
import { z } from "zod";
import { assignOrganizationCustomRole } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string; memberUserId: string }>;
};

const schema = z.object({
  customRoleId: z.string().trim().min(1).max(128).nullable(),
}).strict();

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, schema);
    if ("response" in body) return body.response;

    const { organizationId, memberUserId } = await context.params;
    const member = await assignOrganizationCustomRole({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      memberUserId,
      customRoleId: body.data.customRoleId,
    });

    return securityJson({ success: true, member });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
