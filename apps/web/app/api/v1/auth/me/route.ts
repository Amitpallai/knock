import { NextRequest } from "next/server";
import { z } from "zod";

import {
  validateSession,
  resolvePublicEnvironment,
  PublicEnvironmentResolutionError,
  RateLimitExceededError,
} from "@knock/auth-server";

import {
  getUserProfile,
  updateUserProfile,
  deleteUserAccount,
  UserProfileError,
} from "@knock/auth-server";

import {
  readSecurityBody,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const profileSchema = z.object({
  firstName: z.string().trim().max(100).nullable().optional(),
  lastName: z.string().trim().max(100).nullable().optional(),
  username: z.union([
    z.string().trim().min(3).max(30).regex(/^[a-zA-Z0-9_-]+$/),
    z.null(),
  ]).optional(),
  imageUrl: z.union([
    z.string().url().max(2048).refine((value) => {
      try {
        return new URL(value).protocol === "https:";
      } catch {
        return false;
      }
    }),
    z.null(),
  ]).optional(),
}).strict().refine(
  (value) => Object.keys(value).length > 0,
);

const deleteSchema = z.object({
  password: z.string().min(1).max(1024),
  confirmation: z.literal("DELETE"),
}).strict();

async function authenticate(
  request: NextRequest,
  requireOrigin: boolean,
) {
  const origin = request.headers.get("origin");

  if (
    (requireOrigin && !origin) ||
    (origin && origin !== request.nextUrl.origin)
  ) {
    return {
      response: securityJson(
        { error: "Cross-origin requests are not allowed." },
        403,
      ),
    };
  }

  let environment;

  try {
    environment = await resolvePublicEnvironment(request.nextUrl.origin);
  } catch (error) {
    if (error instanceof PublicEnvironmentResolutionError) {
      return {
        response: securityJson(
          { error: "Unable to resolve this application." },
          403,
        ),
      };
    }

    throw error;
  }

  const isProduction = process.env.NODE_ENV === "production";
  const token = request.cookies.get(
    isProduction
      ? "__Host-knock_session"
      : "knock_session",
  )?.value;

  if (!token) {
    return {
      response: securityJson(
        { error: "Authentication is required." },
        401,
      ),
    };
  }

  const session = await validateSession(
    token,
    environment.environmentId,
  );

  if (!session) {
    return {
      response: securityJson(
        { error: "Session is invalid or expired." },
        401,
      ),
    };
  }

  return {
    environmentId: environment.environmentId,
    session,
  };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticate(request, false);

    if ("response" in auth) {
      return auth.response;
    }

    const user = await getUserProfile(
      auth.environmentId,
      auth.session.userId,
    );

    if (!user) {
      return securityJson({ error: "User not found." }, 404);
    }

    return securityJson({ user });
  } catch (error) {
    console.error("[Knock profile GET]", error);
    return securityJson(
      { error: "Unable to retrieve your profile." },
      500,
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticate(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const body = await readSecurityBody(request, profileSchema);

    if ("response" in body) {
      return body.response;
    }

    const user = await updateUserProfile(
      auth.environmentId,
      auth.session.userId,
      body.data,
    );

    if (!user) {
      return securityJson({ error: "User not found." }, 404);
    }

    return securityJson({
      success: true,
      user,
    });
  } catch (error) {
    if (error instanceof UserProfileError) {
      const status =
        error.code === "USERNAME_TAKEN" ? 409 :
        error.code === "USER_NOT_FOUND" ? 404 : 400;

      return securityJson({ error: error.message, code: error.code }, status);
    }

    console.error("[Knock profile PATCH]", error);
    return securityJson(
      { error: "Unable to update your profile." },
      500,
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await authenticate(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const body = await readSecurityBody(request, deleteSchema);

    if ("response" in body) {
      return body.response;
    }

    await deleteUserAccount({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      password: body.data.password,
    });

    const response = securityJson({
      success: true,
      message: "Your account has been deleted.",
    });

    const isProduction = process.env.NODE_ENV === "production";

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_session"
        : "knock_session",
      value: "",
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: new Date(0),
      maxAge: 0,
    });

    return response;
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      const response = securityJson(
        { error: "Too many account deletion attempts. Please try again later." },
        429,
      );
      response.headers.set(
        "Retry-After",
        String(error.retryAfterSeconds),
      );
      return response;
    }

    if (error instanceof UserProfileError) {
      const status =
        error.code === "USER_NOT_FOUND" ? 404 :
        error.code === "INVALID_PASSWORD" ? 403 :
        error.code === "SOLE_ORGANIZATION_OWNER" ? 409 :
        400;

      return securityJson(
        { error: error.message, code: error.code },
        status,
      );
    }

    console.error("[Knock account DELETE]", error);
    return securityJson(
      { error: "Unable to delete your account." },
      500,
    );
  }
}
