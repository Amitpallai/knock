import { NextRequest } from "next/server";
import { z } from "zod";
import {
  createOrganizationInvitation,
  getOrganization,
  listOrganizationInvitations,
  cancelOrganizationInvitation,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { sendOrganizationInvitationEmail } from "@/lib/account-security-email";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

const createSchema = z.object({
  email: z.string().trim().email().max(320),
  role: z.enum(["ADMIN", "MEMBER"]).optional(),
  customRoleId: z.string().trim().min(1).max(128).optional(),
}).strict();

export async function GET(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const { organizationId } = await context.params;
    const invitations = await listOrganizationInvitations({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    return securityJson({ invitations });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, createSchema);
    if ("response" in body) return body.response;

    const { organizationId } = await context.params;

    const organization = await getOrganization({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    const created = await createOrganizationInvitation({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      ...body.data,
    });

    try {
      await sendOrganizationInvitationEmail({
        to: created.invitation.email,
        token: created.token,
        organizationName: organization.name,
        role: body.data.role ?? "MEMBER",
      });
    } catch (emailError) {
      try {
        await cancelOrganizationInvitation({
          environmentId: auth.environmentId,
          organizationId,
          userId: auth.session.userId,
          invitationId: created.invitation.id,
        });
      } catch (cancelError) {
        console.error(
          "[Knock organization invitation] Failed to cancel after email failure.",
          cancelError,
        );
      }

      console.error(
        "[Knock organization invitation] Email delivery failed.",
        emailError,
      );

      return securityJson(
        { error: "The invitation email could not be delivered. Please try again." },
        503,
      );
    }

    return securityJson(
      { success: true, invitation: created.invitation },
      201,
    );
  } catch (error) {
    return organizationErrorResponse(error);
  }
}