import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  CustomerUserManagementError,
  endCustomerUserImpersonation,
  issueCustomerUserImpersonationToken,
  RateLimitExceededError,
  requestCustomerUserEmailVerification,
  requestCustomerUserPasswordReset,
  restoreCustomerUser,
  setCustomerUserEmailVerified,
  startCustomerUserImpersonation,
} from "@knock/auth-server";
import {
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "@/lib/account-security-email";
import {
  hasValidPlatformOrigin,
  platformBodyErrorResponse,
  platformJsonError,
  PLATFORM_NO_STORE_HEADERS,
  readPlatformJsonBody,
} from "@/lib/platform-api";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string; userId: string }>;
};

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("password_reset") }).strict(),
  z.object({ action: z.literal("email_verification_resend") }).strict(),
  z.object({ action: z.literal("email_verified") }).strict(),
  z.object({ action: z.literal("email_unverified") }).strict(),
  z.object({
    action: z.literal("impersonation_start"),
    reason: z.string().trim().min(10).max(500),
  }).strict(),
  z.object({
    action: z.literal("impersonation_token"),
    impersonationId: z.string().trim().min(1).max(128),
  }).strict(),
  z.object({
    action: z.literal("impersonation_end"),
    impersonationId: z.string().trim().min(1).max(128),
  }).strict(),
  z.object({ action: z.literal("restore") }).strict(),
]);

function errorResponse(error: unknown) {
  if (!(error instanceof CustomerUserManagementError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400
    : error.code === "FORBIDDEN" ? 403
    : error.code === "NOT_FOUND" ? 404
    : error.code === "EXPORT_LIMIT" ? 413
    : 409;

  return platformJsonError(error.message, status);
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const body = await readPlatformJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return platformJsonError("Invalid customer user action.", 400);
    }

    const { environmentId, userId: targetUserId } = await context.params;
    const common = {
      actorPlatformUserId: user.id,
      environmentId,
      targetUserId,
      userAgent: request.headers.get("user-agent"),
    };

    switch (parsed.data.action) {
      case "password_reset": {
        const result = await requestCustomerUserPasswordReset({
          ...common,
        });
        if (!result?.email) {
          return platformJsonError(
            "Password reset is unavailable for this account.",
            409,
          );
        }

        try {
          await sendPasswordResetEmail({
            to: result.email,
            token: result.token,
          });
        } catch {
          console.error("Admin-initiated password reset email delivery failed.");
          return platformJsonError(
            "The reset link was created, but email delivery failed.",
            502,
          );
        }
        return NextResponse.json(
          { sent: true },
          { headers: PLATFORM_NO_STORE_HEADERS },
        );
      }
      case "email_verification_resend": {
        const result = await requestCustomerUserEmailVerification({
          ...common,
        });
        if (!result?.email) {
          return platformJsonError(
            "Email verification is unavailable for this account.",
            409,
          );
        }

        try {
          await sendVerificationEmail({
            to: result.email,
            token: result.token,
          });
        } catch {
          console.error("Admin-initiated email verification delivery failed.");
          return platformJsonError(
            "The verification link was created, but email delivery failed.",
            502,
          );
        }
        return NextResponse.json(
          { sent: true },
          { headers: PLATFORM_NO_STORE_HEADERS },
        );
      }
      case "email_verified":
      case "email_unverified": {
        const result = await setCustomerUserEmailVerified({
          ...common,
          verified: parsed.data.action === "email_verified",
        });
        return NextResponse.json(result, {
          headers: PLATFORM_NO_STORE_HEADERS,
        });
      }
      case "impersonation_start": {
        const result = await startCustomerUserImpersonation({
          ...common,
          reason: parsed.data.reason,
        });
        return NextResponse.json(result, {
          headers: PLATFORM_NO_STORE_HEADERS,
        });
      }
      case "impersonation_token": {
        const result = await issueCustomerUserImpersonationToken({
          actorPlatformUserId: user.id,
          environmentId,
          targetUserId,
          impersonationId: parsed.data.impersonationId,
          userAgent: request.headers.get("user-agent"),
        });
        return NextResponse.json(result, {
          headers: PLATFORM_NO_STORE_HEADERS,
        });
      }
      case "impersonation_end": {
        const result = await endCustomerUserImpersonation({
          ...common,
          impersonationId: parsed.data.impersonationId,
        });
        return NextResponse.json(result, {
          headers: PLATFORM_NO_STORE_HEADERS,
        });
      }
      case "restore": {
        const result = await restoreCustomerUser(common);
        return NextResponse.json(result, {
          headers: PLATFORM_NO_STORE_HEADERS,
        });
      }
    }
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;
    const response = errorResponse(error);
    if (response) return response;
    if (error instanceof RateLimitExceededError) {
      return NextResponse.json(
        { error: "Too many requests. Please try again later." },
        {
          status: 429,
          headers: {
            ...PLATFORM_NO_STORE_HEADERS,
            "Retry-After": String(error.retryAfterSeconds),
          },
        },
      );
    }

    console.error("Customer user action failed.");
    return platformJsonError("Unable to complete customer user action.", 500);
  }
}
