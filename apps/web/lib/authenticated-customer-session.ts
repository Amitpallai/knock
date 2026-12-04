import { NextRequest, NextResponse } from "next/server";
import {
  validateSession,
  resolvePublicEnvironment,
  PublicEnvironmentResolutionError,
} from "@knock/auth-server";

import { securityJson } from "@/lib/account-security-api";

type AuthenticatedCustomerSession = NonNullable<
  Awaited<ReturnType<typeof validateSession>>
>;

type CustomerSessionAuthentication =
  | { response: NextResponse }
  | {
      environmentId: string;
      session: AuthenticatedCustomerSession;
      cookieName: string;
      isProduction: boolean;
    };

export async function authenticateCustomerSession(
  request: NextRequest,
  requireOrigin: boolean,
): Promise<CustomerSessionAuthentication> {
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
  const cookieName = isProduction
    ? "__Host-knock_session"
    : "knock_session";

  const token = request.cookies.get(cookieName)?.value;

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
    cookieName,
    isProduction,
  };
}

export function clearCustomerSessionCookie(
  response: NextResponse,
  cookieName: string,
  isProduction: boolean,
) {
  response.cookies.set({
    name: cookieName,
    value: "",
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
    maxAge: 0,
  });

  return response;
}
