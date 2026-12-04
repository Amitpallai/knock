import { NextRequest } from "next/server";
import { z } from "zod";
import {
  addOrganizationMember,
  listOrganizationMembers,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

const addSchema = z.object({
  memberUserId: z.string().trim().min(1).max(128),
  role: z.enum(["ADMIN", "MEMBER"]).optional(),
}).strict();

export async function GET(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const { organizationId } = await context.params;
    const members = await listOrganizationMembers({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    return securityJson({ members });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, addSchema);
    if ("response" in body) return body.response;

    const { organizationId } = await context.params;
    const member = await addOrganizationMember({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      ...body.data,
    });

    return securityJson({ success: true, member }, 201);
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
