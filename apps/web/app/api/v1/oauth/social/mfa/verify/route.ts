import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readLimitedRequestText } from "@/lib/read-limited-request-text";

import {
  createSession,
  MfaError,
  RateLimitExceededError,
  verifyMfaChallenge,
} from "@knock/auth-server";

import {
  createOAuthAuthorizeUrl,
  validateHostedOAuthRequest,
} from "@/lib/hosted-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MFA_COOKIE = "knock_social_mfa";
const SESSION_COOKIE = "knock_session";

const bodySchema = z.object({
  code: z.string().trim().min(1).max(128),
}).strict();

const contextSchema = z.object({
  environmentId: z.string().min(1).max(128),
  environmentName: z.string().min(1).max(200),
  applicationName: z.string().min(1).max(200),
  redirectUri: z.string().url().max(2048),
  state: z.string().min(1).max(512),
  codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  scopes: z.array(z.enum(["profile:read", "email:read"])).max(2),
}).strict();

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "Pragma": "no-cache",
      },
    },
  );
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");

  if (!origin || origin !== request.nextUrl.origin) {
    return jsonError("Invalid request origin.", 403);
  }

  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return jsonError("Content-Type must be application/json.", 415);
  }

  const rawBody = await readLimitedRequestText(request, 4 * 1024);

  if (rawBody === null) {
    return jsonError("Request body is too large.", 413);
  }
  const challengeToken = request.cookies.get(MFA_COOKIE)?.value;

  if (!challengeToken || !/^[A-Za-z0-9_-]{40,64}$/.test(challengeToken)) {
    return jsonError("The social MFA challenge has expired. Sign in again.", 401);
  }

  let body: unknown;

  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonError("Invalid JSON body.", 400);
  }

  const parsedBody = bodySchema.safeParse(body);
  if (!parsedBody.success) {
    return jsonError("Enter a valid authentication or recovery code.", 400);
  }

  try {
    const verified = await verifyMfaChallenge({
      challengeToken,
      code: parsedBody.data.code,
    });

    const contextResult = contextSchema.safeParse(verified.context);
    if (!contextResult.success) {
      return jsonError("The authorization request is invalid.", 400);
    }

    const context = contextResult.data;

    if (context.environmentId !== verified.environmentId) {
      return jsonError("The authorization environment is invalid.", 400);
    }

    const refreshedContext = await validateHostedOAuthRequest({
      responseType: "code",
      clientId: context.environmentId,
      redirectUri: context.redirectUri,
      state: context.state,
      codeChallenge: context.codeChallenge,
      codeChallengeMethod: "S256",
      scope: context.scopes.join(" "),
    });

    const session = await createSession({
      environmentId: verified.environmentId,
      userId: verified.userId,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
    });

    const isProduction = process.env.NODE_ENV === "production";
    const response = NextResponse.json(
      { redirectTo: createOAuthAuthorizeUrl(refreshedContext) },
      {
        headers: {
          "Cache-Control": "no-store",
          "Pragma": "no-cache",
        },
      },
    );

    response.cookies.set({
      name: isProduction ? "__Host-knock_session" : SESSION_COOKIE,
      value: session.token,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: session.session.expiresAt,
    });

    response.cookies.set({
      name: MFA_COOKIE,
      value: "",
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });

    return response;
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return jsonError("Too many verification attempts. Try again later.", 429);
    }

    if (error instanceof MfaError) {
      return jsonError("The authentication or recovery code is invalid or expired.", 401);
    }

    console.error("[Knock social MFA verification]", error);
    return jsonError("Unable to complete verification.", 400);
  }
}
