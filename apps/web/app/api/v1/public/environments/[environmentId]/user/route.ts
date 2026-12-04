import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@knock/auth-server";
import {
  applyOAuthCors,
  getOAuthCorsHeaders,
  oauthOptionsResponse,
} from "@/lib/oauth-cors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string }>;
};

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      Vary: "Authorization",
    },
  });
}

async function handleGet(
  request: NextRequest,
  context: RouteContext,
) {
  const authorization = request.headers.get("authorization");

  if (!authorization || !/^Bearer\s+\S+$/i.test(authorization)) {
    return jsonResponse(
      { error: "unauthorized", message: "A Bearer access token is required." },
      401,
    );
  }

  const token = authorization.replace(/^Bearer\s+/i, "");

  if (token.length > 16_384) {
    return jsonResponse(
      { error: "unauthorized", message: "The access token is invalid." },
      401,
    );
  }

  const { environmentId } = await context.params;

  if (!environmentId || environmentId.length > 200) {
    return jsonResponse(
      { error: "invalid_request", message: "Invalid environment ID." },
      400,
    );
  }

  const verified = await verifyAccessToken(token, environmentId);

  if (!verified) {
    return jsonResponse(
      { error: "unauthorized", message: "The access token is invalid or expired." },
      401,
    );
  }

  const scopes = verified.claims.scope
    ? verified.claims.scope.split(" ")
    : [];

  if (!scopes.includes("profile:read")) {
    return jsonResponse(
      {
        error: "insufficient_scope",
        message: "The profile:read scope is required.",
      },
      403,
    );
  }

  const user = verified.session.user;

  const profile: Record<string, unknown> = {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    imageUrl: user.imageUrl,
  };

  if (scopes.includes("email:read")) {
    profile.email = user.email;
    profile.emailVerified = user.emailVerifiedAt !== null;
  }

  return jsonResponse({ user: profile });
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
) {
  const origin = request.headers.get("origin");

  if (!origin) return handleGet(request, context);

  const { environmentId } = await context.params;
  const corsHeaders = await getOAuthCorsHeaders(environmentId, origin);

  if (!corsHeaders) {
    return jsonResponse(
      { error: "invalid_request", message: "This application origin is not authorized." },
      403,
    );
  }

  corsHeaders.set("Access-Control-Allow-Methods", "GET, OPTIONS");

  return applyOAuthCors(
    await handleGet(request, context),
    corsHeaders,
  );
}

export async function OPTIONS(
  request: NextRequest,
  context: RouteContext,
) {
  const { environmentId } = await context.params;

  return oauthOptionsResponse(
    request,
    environmentId,
    "GET, OPTIONS",
  );
}