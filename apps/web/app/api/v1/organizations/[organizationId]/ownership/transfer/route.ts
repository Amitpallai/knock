import { NextRequest } from "next/server";
import { z } from "zod";
import { transferOrganizationOwnership } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string }>;
};

const transferSchema = z
  .object({
    newOwnerUserId: z.string().trim().min(1).max(128),
  })
  .strict();

export async function POST(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const parsed = await readSecurityBody(request, transferSchema);

    if ("response" in parsed) {
      return parsed.response;
    }

    const { organizationId } = await context.params;

    const ownership = await transferOrganizationOwnership({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      newOwnerUserId: parsed.data.newOwnerUserId,
    });

    return securityJson({ success: true, ownership });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
