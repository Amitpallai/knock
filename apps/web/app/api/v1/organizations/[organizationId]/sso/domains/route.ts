import { NextRequest } from "next/server";
import { z } from "zod";
import { createOrganizationSsoDomain } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

const schema = z
  .object({
    domain: z.string().trim().min(3).max(253),
  })
  .strict();

export async function POST(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, schema);
    if ("response" in body) return body.response;

    const { organizationId } = await context.params;
    const result = await createOrganizationSsoDomain({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      domain: body.data.domain,
    });

    return securityJson({ success: true, ...result }, 201);
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
