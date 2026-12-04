import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  RefreshTokenError,
  revokeRefreshToken,
} from "@knock/auth-server";
import {
  applyOAuthCors,
  getOAuthCorsHeaders,
  oauthOptionsResponse,
} from "@/lib/oauth-cors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const revokeSchema = z.object({
  client_id: z.string().min(1).max(128),
  token: z.string().min(1).max(4096),
  token_type_hint: z.enum(["access_token", "refresh_token"]).optional(),
}).strict();

const noStoreHeaders = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

function response(body: Record<string, never>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: noStoreHeaders,
  });
}

async function readBody(request: NextRequest): Promise<unknown> {
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    if (Number(contentLength) > MAX_BODY_BYTES) {
      throw new Error("BODY_TOO_LARGE");
    }
  }

  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();

  if (
    contentType !== "application/json" &&
    contentType !== "application/x-www-form-urlencoded"
  ) {
    throw new Error("UNSUPPORTED_CONTENT_TYPE");
  }

  const raw = await request.text();

  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    throw new Error("BODY_TOO_LARGE");
  }

  if (contentType === "application/json") {
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error("INVALID_JSON");
    }
  }

  const params = new URLSearchParams(raw);
  const body: Record<string, string> = {};

  for (const [key, value] of params.entries()) {
    if (Object.prototype.hasOwnProperty.call(body, key)) {
      throw new Error("DUPLICATE_FORM_PARAMETER");
    }

    body[key] = value;
  }

  return body;
}

async function readClientId(request: NextRequest): Promise<string | null> {
  try {
    const contentType = (
      request.headers.get("content-type") ?? ""
    ).split(";")[0]?.trim().toLowerCase();

    const raw = await request.clone().text();

    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return null;

    if (contentType === "application/json") {
      const body: unknown = JSON.parse(raw);

      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return null;
      }

      const value = (body as Record<string, unknown>).client_id;
      return typeof value === "string" ? value : null;
    }

    if (contentType === "application/x-www-form-urlencoded") {
      const params = new URLSearchParams(raw);
      const values = params.getAll("client_id");
      return values.length === 1 ? values[0] ?? null : null;
    }

    return null;
  } catch {
    return null;
  }
}

async function handlePost(request: NextRequest) {
  let body: unknown;

  try {
    body = await readBody(request);
  } catch {
    return response({}, 400);
  }

  const parsed = revokeSchema.safeParse(body);

  if (!parsed.success) {
    return response({}, 400);
  }

  const { client_id: environmentId, token, token_type_hint } = parsed.data;

  // Access tokens are short-lived and cannot be independently revoked.
  if (token_type_hint === "access_token") {
    return response({});
  }

  try {
    await revokeRefreshToken({
      environmentId,
      refreshToken: token,
    });

    // RFC 7009: unknown, expired, and already-revoked tokens are success.
    return response({});
  } catch (error) {
    if (error instanceof RefreshTokenError) {
      return response({});
    }

    console.error("[Knock OAuth revocation] Internal revocation failure.");
    return response({}, 500);
  }
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");

  // Preserve server-to-server OAuth clients.
  if (!origin) return handlePost(request);

  const clientId = await readClientId(request);
  const queryClientId = request.nextUrl.searchParams.get("client_id");

  if (!clientId || queryClientId !== clientId) {
    return response({}, 400);
  }

  const corsHeaders = await getOAuthCorsHeaders(clientId, origin);

  if (!corsHeaders) {
    return response({}, 403);
  }

  corsHeaders.set("Access-Control-Allow-Methods", "POST, OPTIONS");

  return applyOAuthCors(await handlePost(request), corsHeaders);
}

export async function OPTIONS(request: NextRequest) {
  return oauthOptionsResponse(
    request,
    request.nextUrl.searchParams.get("client_id"),
    "POST, OPTIONS",
  );
}