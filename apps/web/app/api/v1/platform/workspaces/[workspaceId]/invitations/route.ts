import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { z } from "zod";
import {
  cancelWorkspaceInvitation,
  createWorkspaceInvitation,
  WorkspaceMemberError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformBodyErrorResponse,
  platformJsonError,
  readPlatformJsonBody,
} from "@/lib/platform-api";

export const runtime = "nodejs";

const invitationSchema = z
  .object({
    email: z.string().trim().email().max(320),
    role: z.enum(["ADMIN", "DEVELOPER", "BILLING", "VIEWER"]),
  })
  .strict();

type RouteContext = {
  params: Promise<{ workspaceId: string }>;
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return entities[character] ?? character;
  });
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const body = await readPlatformJsonBody(request);
    const parsed = invitationSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid invitation details.",
          issues: parsed.error.flatten(),
        },
        {
          status: 400,
          headers: {
            "Cache-Control": "no-store, max-age=0",
            Pragma: "no-cache",
          },
        },
      );
    }

    const { workspaceId } = await context.params;

    if (!workspaceId || workspaceId.length > 128) {
      return platformJsonError("Invalid workspace ID.", 400);
    }

    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;

    if (!apiKey || !from || !appUrl) {
      return platformJsonError(
        "Invitation email delivery is not configured.",
        503,
      );
    }

    let baseUrl: URL;

    try {
      baseUrl = new URL(appUrl);

      if (
        baseUrl.protocol !== "https:" &&
        baseUrl.hostname !== "localhost"
      ) {
        return platformJsonError(
          "The application URL must use HTTPS.",
          500,
        );
      }
    } catch {
      return platformJsonError("Invalid application URL configuration.", 500);
    }

    const { invitation, token } = await createWorkspaceInvitation({
      userId: user.id,
      workspaceId,
      email: parsed.data.email,
      role: parsed.data.role,
    });

    const invitationUrl = new URL("/accept-invitation", baseUrl);
    invitationUrl.searchParams.set("token", token);

    const safeEmail = escapeHtml(invitation.email);
    const safeRole = escapeHtml(invitation.role);
    const resend = new Resend(apiKey);

    try {
      const { error } = await resend.emails.send({
        from,
        to: [invitation.email],
        subject: "You're invited to join a workspace on Knock",
        html: `
          <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#171717">
            <h2>You're invited to Knock</h2>
            <p>You have been invited to join a workspace as <strong>${safeRole}</strong>.</p>
            <p>Invitation email: ${safeEmail}</p>
            <p>
              <a href="${escapeHtml(invitationUrl.toString())}"
                 style="display:inline-block;padding:12px 20px;background:#171717;color:#ffffff;text-decoration:none;border-radius:8px">
                Accept invitation
              </a>
            </p>
            <p>This invitation expires in 7 days.</p>
            <p>If you were not expecting this invitation, you can ignore this email.</p>
          </div>
        `,
      });

      if (error) {
        throw new Error("EMAIL_DELIVERY_FAILED");
      }
    } catch {
      try {
        await cancelWorkspaceInvitation({
          userId: user.id,
          workspaceId,
          invitationId: invitation.id,
        });
      } catch {
        console.error("Failed to cancel an undelivered workspace invitation.");
      }

      console.error("Workspace invitation email delivery failed.");

      return platformJsonError(
        "Unable to deliver the invitation email. No active invitation was retained.",
        503,
      );
    }

    return NextResponse.json(
      {
        invitation: {
          id: invitation.id,
          email: invitation.email,
          role: invitation.role,
          expiresAt: invitation.expiresAt,
          createdAt: invitation.createdAt,
        },
        message: "Invitation email sent.",
      },
      {
        status: 201,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          Pragma: "no-cache",
        },
      },
    );
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);

    if (bodyError) return bodyError;

    if (error instanceof WorkspaceMemberError) {
      const status =
        error.code === "INVALID_INPUT" ? 400 :
        error.code === "NOT_FOUND" ? 404 :
        error.code === "FORBIDDEN" || error.code === "OWNER_PROTECTED" ? 403 :
        error.code === "INVITATION_EXISTS" || error.code === "ALREADY_MEMBER" ? 409 :
        400;

      return platformJsonError(error.message, status);
    }

    console.error("Workspace invitation creation failed.");
    return platformJsonError("Unable to create workspace invitation.", 500);
  }
}
