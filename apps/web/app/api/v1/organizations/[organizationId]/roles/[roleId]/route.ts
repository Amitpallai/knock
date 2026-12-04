import { NextRequest } from "next/server";
import { z } from "zod";
import {
  deleteOrganizationCustomRole,
  ORGANIZATION_PERMISSIONS,
  updateOrganizationCustomRole,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string; roleId: string }>;
};

const schema = z.object({
  name: z.string().trim().min(2).max(50).optional(),
  permissions: z.array(z.enum(ORGANIZATION_PERMISSIONS))
    .max(ORGANIZATION_PERMISSIONS.length)
    .optional(),
}).strict().refine(
  (value) => value.name !== undefined || value.permissions !== undefined,
  "Provide a role name or permission set to update.",
);

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, schema);
    if ("response" in body) return body.response;

    const { organizationId, roleId } = await context.params;
    const role = await updateOrganizationCustomRole({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      roleId,
      ...body.data,
    });

    return securityJson({ success: true, role });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const { organizationId, roleId } = await context.params;
    const result = await deleteOrganizationCustomRole({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      roleId,
    });

    return securityJson({ success: true, role: result });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
