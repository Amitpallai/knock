import { NextRequest } from "next/server";
import { z } from "zod";
import {
  resetPassword,
  RateLimitExceededError,
} from "@knock/auth-server";
import {
  readSecurityBody,
  resolveSecurityEnvironment,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  newPassword: z.string().min(12).max(1024),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const environment = await resolveSecurityEnvironment(request);

    if ("response" in environment) {
      return environment.response;
    }

    const body = await readSecurityBody(request, schema);

    if ("response" in body) {
      return body.response;
    }

    const changed = await resetPassword({
      environmentId: environment.environmentId,
      token: body.data.token,
      newPassword: body.data.newPassword,
    });

    if (!changed) {
      return securityJson(
        { error: "This password reset link is invalid, expired, or already used." },
        400,
      );
    }

    return securityJson({
      success: true,
      message: "Your password has been changed. Please sign in again.",
    });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return securityJson(
        { error: "Too many attempts. Please try again later." },
        429,
      );
    }

    if (
      error instanceof Error &&
      error.message.startsWith("Password must be")
    ) {
      return securityJson(
        { error: "Password must be at least 12 characters and no more than 1024 bytes." },
        400,
      );
    }

    console.error("[Knock password reset confirmation]", error);

    return securityJson(
      { error: "Unable to reset your password. Please try again." },
      500,
    );
  }
}