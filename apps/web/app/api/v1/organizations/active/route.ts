import { NextRequest } from "next/server";
import { z } from "zod";
import { setActiveOrganization } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  organizationId: z.string().trim().min(1).max(128).nullable(),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, schema);
    if ("response" in body) return body.response;

    const result = await setActiveOrganization({
      environmentId: auth.environmentId,
      sessionId: auth.session.id,
      userId: auth.session.userId,
      organizationId: body.data.organizationId,
    });

    return securityJson({ success: true, ...result });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}