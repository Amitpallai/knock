import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createPlatformSession,
  PlatformOwnerRegistrationError,
  registerPlatformOwner,
} from "@knock/auth-server";
import {
  hasValidPlatformOrigin,
  platformBodyErrorResponse,
  platformJsonError,
  PLATFORM_NO_STORE_HEADERS,
  readPlatformJsonBody,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const signUpSchema = z.object({
  email: z.string().trim().email().max(320),
  name: z.string().trim().min(2).max(100),
  password: z.string().min(12).max(1024),
  workspaceName: z.string().trim().min(2).max(80),
  applicationName: z.string().trim().min(2).max(80),
}).strict();

export async function POST(request: NextRequest) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Request origin is not authorized.", 403);
    }

    const contentType = (request.headers.get("content-type") ?? "")
      .split(";")[0]
      ?.trim()
      .toLowerCase();

    if (contentType !== "application/json") {
      return platformJsonError("Use application/json.", 415);
    }

    const body = await readPlatformJsonBody(request);
    const parsed = signUpSchema.safeParse(body);

    if (!parsed.success) {
      return platformJsonError(
        "Enter a valid name, email, password (at least 12 characters), workspace name, and application name.",
        400,
      );
    }

    const registration = await registerPlatformOwner(parsed.data);
    const session = await createPlatformSession({
      userId: registration.user.id,
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
    });

    const isProduction = process.env.NODE_ENV === "production";
    const response = NextResponse.json(
      {
        user: registration.user,
        workspace: registration.workspace,
        application: registration.application,
        emailVerificationRequired: false,
      },
      {
        status: 201,
        headers: PLATFORM_NO_STORE_HEADERS,
      },
    );

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_platform_session"
        : "knock_platform_session",
      value: session.token,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: session.session.expiresAt,
    });

    return response;
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;

    if (error instanceof PlatformOwnerRegistrationError) {
      const status =
        error.code === "INVALID_INPUT"
          ? 400
          : error.code === "RATE_LIMITED"
            ? 429
            : 409;

      return NextResponse.json(
        { error: error.message },
        {
          status,
          headers: {
            ...PLATFORM_NO_STORE_HEADERS,
            ...(status === 429 ? { "Retry-After": "900" } : {}),
          },
        },
      );
    }

    console.error("[Knock platform sign-up]", error);
    return platformJsonError("Unable to create the platform owner account.", 500);
  }
}
