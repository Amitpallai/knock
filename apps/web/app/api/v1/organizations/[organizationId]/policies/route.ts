import { NextRequest } from "next/server";
import { z } from "zod";
import {
  getOrganizationPolicies,
  updateOrganizationPolicies,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

const seconds = z.number().int().min(60).max(60 * 60 * 24 * 90).nullable();
const schema = z.object({
  domainAutoJoinEnabled: z.boolean().optional(),
  domainInvitationPolicy: z.enum(["ANY_EMAIL", "VERIFIED_DOMAINS_ONLY"]).optional(),
  requireVerifiedEmail: z.boolean().optional(),
  requireMfa: z.boolean().optional(),
  sessionMaxLifetimeSeconds: seconds.optional(),
  sessionIdleTimeoutSeconds: seconds.optional(),
}).strict();

export async function GET(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const { organizationId } = await context.params;
    const policies = await getOrganizationPolicies({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    return securityJson({ policies });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, schema);
    if ("response" in body) return body.response;

    const { organizationId } = await context.params;
    const policies = await updateOrganizationPolicies({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      ...body.data,
    });

    return securityJson({ success: true, policies });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
