import { NextRequest } from "next/server";
import { z } from "zod";
import {
  createOrganizationCustomRole,
  listOrganizationCustomRoles,
  ORGANIZATION_PERMISSIONS,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

const roleSchema = z.object({
  name: z.string().trim().min(2).max(50),
  permissions: z.array(z.enum(ORGANIZATION_PERMISSIONS)).max(
    ORGANIZATION_PERMISSIONS.length,
  ),
}).strict();

export async function GET(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const { organizationId } = await context.params;
    const roles = await listOrganizationCustomRoles({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    return securityJson({ roles });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, roleSchema);
    if ("response" in body) return body.response;

    const { organizationId } = await context.params;
    const role = await createOrganizationCustomRole({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      ...body.data,
    });

    return securityJson({ success: true, role }, 201);
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
