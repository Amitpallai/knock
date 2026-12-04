import { NextRequest } from "next/server";
import {
  deleteOrganizationSsoDomain,
  verifyOrganizationSsoDomain,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string; domainId: string }>;
};

export async function POST(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const { organizationId, domainId } = await context.params;
    const result = await verifyOrganizationSsoDomain({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      domainId,
    });

    return securityJson({ success: true, ...result });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const { organizationId, domainId } = await context.params;
    const result = await deleteOrganizationSsoDomain({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      domainId,
    });

    return securityJson({ success: true, ...result });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
