import { NextRequest } from "next/server";
import { z } from "zod";
import {
  createOrganizationScimToken,
  listOrganizationScimTokens,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

const schema = z
  .object({
    name: z.string().trim().min(1).max(100),
  })
  .strict();

export async function GET(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const { organizationId } = await context.params;
    const tokens = await listOrganizationScimTokens({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    return securityJson({ tokens });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, schema);
    if ("response" in body) return body.response;

    const { organizationId } = await context.params;
    const result = await createOrganizationScimToken({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      name: body.data.name,
    });

    return securityJson({ success: true, ...result }, 201);
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
