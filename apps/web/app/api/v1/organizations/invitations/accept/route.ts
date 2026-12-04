import { NextRequest } from "next/server";
import { z } from "zod";
import { acceptOrganizationInvitation } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const acceptSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, acceptSchema);
    if ("response" in body) return body.response;

    const result = await acceptOrganizationInvitation({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      token: body.data.token,
    });

    return securityJson({
      success: true,
      membership: result.membership,
      organization: result.organization,
    });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}