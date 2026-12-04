import { NextRequest } from "next/server";
import { z } from "zod";
import {
  createOrganization,
  listUserOrganizations,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
}).strict();

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const organizations = await listUserOrganizations({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
    });

    return securityJson({ organizations, activeOrganizationId: auth.session.activeOrganizationId });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, createSchema);
    if ("response" in body) return body.response;

    const organization = await createOrganization({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      name: body.data.name,
    });

    return securityJson({ success: true, organization }, 201);
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
