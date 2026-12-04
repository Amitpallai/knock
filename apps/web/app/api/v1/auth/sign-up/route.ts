import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sendVerificationEmail } from "@/lib/account-security-email";

import {
  registerUser,
  createEmailVerification,
  resolvePublicEnvironment,
  PublicEnvironmentResolutionError,
  RateLimitExceededError,
} from "@knock/auth-server";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16 * 1024;

const signUpSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(12).max(1024),
  username: z.string().trim().regex(/^[A-Za-z0-9_-]{3,30}$/).optional(),
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
}).strict();

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
    },
  });
}

export async function POST(request: NextRequest) {
  try {
    const contentLength = Number(
      request.headers.get("content-length") ?? "0",
    );

    if (
      !Number.isFinite(contentLength) ||
      contentLength < 0 ||
      contentLength > MAX_BODY_BYTES
    ) {
      return jsonResponse(
        { error: "Request body is too large." },
        413,
      );
    }

    const origin = request.headers.get("origin");

    if (!origin) {
      return jsonResponse(
        { error: "A valid application origin is required." },
        403,
      );
    }

    let environment;

    try {
      environment = await resolvePublicEnvironment(origin);
    } catch (error) {
      if (error instanceof PublicEnvironmentResolutionError) {
        return jsonResponse(
          { error: "Application origin is not authorized." },
          403,
        );
      }

      throw error;
    }

    const rawBody = await request.text();

    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return jsonResponse(
        { error: "Request body is too large." },
        413,
      );
    }

    let body: unknown;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse(
        { error: "Invalid JSON request body." },
        400,
      );
    }

    const parsed = signUpSchema.safeParse(body);

    if (!parsed.success) {
      return jsonResponse(
        {
          error: "Invalid sign-up details.",
          issues: parsed.error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })),
        },
        400,
      );
    }

    if (!environment.signInMethods.includes("password")) {
      return jsonResponse(
        {
          code: "SIGN_IN_METHOD_DISABLED",
          error: "Password sign-up is not enabled for this application.",
        },
        403,
      );
    }

    const userAgent = request.headers.get("user-agent")?.slice(0, 512);

    // Do not trust forwarded IP headers until proxy trust is configured.
    const result = await registerUser({
      environmentId: environment.environmentId,
      email: parsed.data.email,
      password: parsed.data.password,
      username: parsed.data.username,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      userAgent: userAgent || undefined,
    });

    // Email delivery is best-effort: the account remains created even if
    // the email provider is temporarily unavailable.
    try {
      const verification = await createEmailVerification({
        environmentId: environment.environmentId,
        userId: result.user.id,
      });

      if (verification?.email) {
        await sendVerificationEmail({
          to: verification.email,
          token: verification.token,
        });
      }
    } catch {
      console.error("[Knock] Initial verification email delivery failed.");
    }

    const response = jsonResponse(
      {
        user: result.user,
        emailVerificationRequired: true,
        session: {
          expiresAt: result.session.session.expiresAt,
        },
      },
      201,
    );

    const isProduction = process.env.NODE_ENV === "production";

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_session"
        : "knock_session",
      value: result.session.token,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: result.session.session.expiresAt,
    });

    return response;
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return NextResponse.json(
        { error: "Too many sign-up attempts. Please try again later." },
        {
          status: 429,
          headers: {
            "Retry-After": String(error.retryAfterSeconds),
            "Cache-Control": "no-store",
          },
        },
      );
    }

    if (
      error instanceof Error &&
      error.message === "An account with this email or username already exists."
    ) {
      return jsonResponse(
        { error: "An account with this email or username already exists." },
        409,
      );
    }

    console.error("[Knock sign-up]", error);

    return jsonResponse(
      { error: "An unexpected authentication error occurred." },
      500,
    );
  }
}
