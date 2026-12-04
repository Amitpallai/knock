import { NextRequest } from "next/server";
import { z } from "zod";
import {
  deleteOrganization,
  getOrganization,
  updateOrganization,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

const updateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  slug: z.string().trim().min(2).max(80).regex(/^[a-zA-Z0-9-]+$/).optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export async function GET(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const { organizationId } = await context.params;
    const organization = await getOrganization({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    return securityJson({ organization });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, updateSchema);
    if ("response" in body) return body.response;

    const { organizationId } = await context.params;
    const organization = await updateOrganization({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      ...body.data,
    });

    return securityJson({ success: true, organization });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const { organizationId } = await context.params;
    const result = await deleteOrganization({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    return securityJson({ success: true, ...result });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
