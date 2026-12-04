import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { applyOAuthCors, getOAuthCorsHeaders, oauthOptionsResponse } from "@/lib/oauth-cors";

import {
  redeemAuthorizationCode,
  rotateRefreshToken,
  issueServiceAccountAccessToken,
  ServiceAccountError,
  AuthorizationCodeError,
  RefreshTokenError,
  AccessTokenError,
} from "@knock/auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const authorizationCodeSchema = z.object({
  grant_type: z.literal("authorization_code"),
  client_id: z.string().min(1).max(200),
  code: z.string().min(32).max(128),
  redirect_uri: z.string().min(1).max(2048),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
}).strict();

const refreshTokenSchema = z.object({
  grant_type: z.literal("refresh_token"),
  client_id: z.string().min(1).max(200),
  refresh_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
}).strict();

const clientCredentialsSchema = z.object({
  grant_type: z.literal("client_credentials"),
  client_id: z.string().min(1).max(200),
  client_secret: z.string().min(1).max(200),
}).strict();

const schema = z.discriminatedUnion("grant_type", [
  authorizationCodeSchema,
  refreshTokenSchema,
  clientCredentialsSchema,
]);

function jsonResponse(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

function oauthError(error: string, description: string, status: number) {
  return jsonResponse({
    error,
    error_description: description,
  }, status);
}

async function readRequestBody(request: NextRequest): Promise<unknown> {
  const contentType = (
    (request.headers.get("content-type") ?? "").split(";")[0] ?? ""
  ).trim().toLowerCase();

  if (
    contentType !== "application/json" &&
    contentType !== "application/x-www-form-urlencoded"
  ) {
    throw new Error("UNSUPPORTED_CONTENT_TYPE");
  }

  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    const declaredLength = Number(contentLength);

    if (!Number.isSafeInteger(declaredLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    if (declaredLength > MAX_BODY_BYTES) {
      throw new Error("BODY_TOO_LARGE");
    }
  }

  if (!request.body) {
    throw new Error("MISSING_BODY");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("BODY_TOO_LARGE");
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let rawBody: string;

  try {
    rawBody = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new Error("INVALID_UTF8");
  }

  if (contentType === "application/json") {
    try {
      return JSON.parse(rawBody);
    } catch {
      throw new Error("INVALID_JSON");
    }
  }

  const params = new URLSearchParams(rawBody);
  const parsedBody: Record<string, string> = {};

  for (const [key, value] of params.entries()) {
    if (Object.prototype.hasOwnProperty.call(parsedBody, key)) {
      throw new Error("DUPLICATE_PARAMETER");
    }

    parsedBody[key] = value;
  }

  return parsedBody;
}

function parseBasicClientCredentials(
  authorization: string | null,
): { clientId: string; clientSecret: string } | null {
  if (!authorization) return null;

  const match = /^Basic\s+(\S+)$/i.exec(authorization);

  if (!match) return null;

  const encoded = match[1];

  if (
    !encoded ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)
  ) {
    return null;
  }

  try {
    const bytes = Buffer.from(encoded, "base64");

    if (bytes.toString("base64") !== encoded) return null;

    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const separator = decoded.indexOf(":");

    if (separator <= 0) return null;

    const decodeFormComponent = (value: string) =>
      decodeURIComponent(value.replace(/\+/g, " "));

    const clientId = decodeFormComponent(decoded.slice(0, separator));
    const clientSecret = decodeFormComponent(decoded.slice(separator + 1));

    if (!clientId || !clientSecret) return null;

    return { clientId, clientSecret };
  } catch {
    return null;
  }
}
async function handlePost(request: NextRequest, body: unknown) {
  try {
    let requestBody = body;

    if (
      body &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      (body as Record<string, unknown>).grant_type === "client_credentials" &&
      request.headers.has("authorization")
    ) {
      const bodyRecord = body as Record<string, unknown>;
      const credentials = parseBasicClientCredentials(
        request.headers.get("authorization"),
      );

      if (!credentials) {
        return oauthError(
          "invalid_client",
          "The client authentication credentials are invalid.",
          401,
        );
      }

      if (
        Object.prototype.hasOwnProperty.call(bodyRecord, "client_id") ||
        Object.prototype.hasOwnProperty.call(bodyRecord, "client_secret")
      ) {
        return oauthError(
          "invalid_request",
          "Use only one client authentication method.",
          400,
        );
      }

      requestBody = {
        ...bodyRecord,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
      };
    }

    const parsed = schema.safeParse(requestBody);

    if (!parsed.success) {
      return oauthError(
        "invalid_request",
        "The token request is invalid.",
        400,
      );
    }

    const data = parsed.data;

    if (data.grant_type === "client_credentials") {
      const result = await issueServiceAccountAccessToken({
        clientId: data.client_id,
        clientSecret: data.client_secret,
      });

      return jsonResponse({
        access_token: result.accessToken,
        token_type: "Bearer",
        expires_in: result.expiresIn,
        scope: result.scope,
      }, 200);
    }

    if (data.grant_type === "authorization_code") {
      const result = await redeemAuthorizationCode({
        environmentId: data.client_id,
        code: data.code,
        redirectUri: data.redirect_uri,
        codeVerifier: data.code_verifier,
      });

      return jsonResponse({
        access_token: result.accessToken,
        token_type: "Bearer",
        expires_in: result.expiresIn,
        refresh_token: result.refreshToken,
        refresh_expires_in: result.refreshExpiresIn,
      }, 200);
    }

    const result = await rotateRefreshToken({
      environmentId: data.client_id,
      refreshToken: data.refresh_token,
    });

    return jsonResponse({
      access_token: result.accessToken,
      token_type: "Bearer",
      expires_in: result.expiresIn,
      refresh_token: result.refreshToken,
      refresh_expires_in: result.refreshExpiresIn,
    }, 200);
  } catch (error) {
    if (error instanceof AuthorizationCodeError) {
      if (error.code === "INVALID_INPUT") {
        return oauthError(
          "invalid_request",
          "The token exchange request is invalid.",
          400,
        );
      }

      return oauthError(
        "invalid_grant",
        "The authorization code is invalid, expired, already used, or does not match the PKCE verifier and redirect URI.",
        400,
      );
    }

    if (error instanceof RefreshTokenError) {
      if (error.code === "INVALID_INPUT") {
        return oauthError(
          "invalid_request",
          "The refresh-token request is invalid.",
          400,
        );
      }

      return oauthError(
        "invalid_grant",
        "The refresh token is invalid, expired, revoked, or has already been used.",
        400,
      );
    }

    if (error instanceof ServiceAccountError) {
      if (error.code === "INVALID_CREDENTIALS") {
        return oauthError("invalid_client", "The service-account credentials are invalid.", 401);
      }
      if (error.code === "INVALID_INPUT") {
        return oauthError("invalid_request", "The client-credentials request is invalid.", 400);
      }
      return oauthError("invalid_client", "The service account is not authorized.", 401);
    }

    if (error instanceof AccessTokenError) {
      console.error("[Knock OAuth token]", error.code);

      if (
        error.code === "SIGNING_KEY_NOT_FOUND" ||
        error.code === "CONFIGURATION"
      ) {
        return oauthError(
          "server_error",
          "Token issuance is not currently configured.",
          503,
        );
      }

      return oauthError(
        "server_error",
        "Unable to issue an access token.",
        500,
      );
    }

    console.error("[Knock OAuth token]", error);

    return oauthError(
      "server_error",
      "An unexpected error occurred during token exchange.",
      500,
    );
  }
}

function requestBodyErrorResponse(error: unknown) {
  if (error instanceof Error) {
    if (error.message === "BODY_TOO_LARGE") {
      return oauthError(
        "invalid_request",
        "The request body is too large.",
        413,
      );
    }

    if (error.message === "UNSUPPORTED_CONTENT_TYPE") {
      return oauthError(
        "invalid_request",
        "Use application/x-www-form-urlencoded or application/json.",
        415,
      );
    }

    if (error.message === "DUPLICATE_PARAMETER") {
      return oauthError(
        "invalid_request",
        "Duplicate request parameters are not allowed.",
        400,
      );
    }
  }

  return oauthError(
    "invalid_request",
    "The request body is invalid.",
    400,
  );
}

export async function POST(request: NextRequest) {
  let body: unknown;

  // Read and enforce the body limit exactly once, before any grant or CORS logic.
  try {
    body = await readRequestBody(request);
  } catch (error) {
    return requestBodyErrorResponse(error);
  }

  const origin = request.headers.get("origin");

  if (!origin) {
    return handlePost(request, body);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return oauthError(
      "invalid_request",
      "The token request is invalid.",
      400,
    );
  }

  const parsedBody = body as Record<string, unknown>;
  const grantType = parsedBody.grant_type;

  if (grantType === "client_credentials") {
    return oauthError(
      "invalid_request",
      "The client-credentials grant is restricted to server-to-server requests.",
      400,
    );
  }

  const clientId = parsedBody.client_id;
  const queryClientId = request.nextUrl.searchParams.get("client_id");

  if (
    typeof clientId !== "string" ||
    !clientId ||
    queryClientId !== clientId
  ) {
    return oauthError(
      "invalid_request",
      "The browser client ID is missing or inconsistent.",
      400,
    );
  }

  const corsHeaders = await getOAuthCorsHeaders(clientId, origin);

  if (!corsHeaders) {
    return oauthError(
      "invalid_request",
      "This application origin is not authorized.",
      403,
    );
  }

  corsHeaders.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  return applyOAuthCors(await handlePost(request, body), corsHeaders);
}
export async function OPTIONS(request: NextRequest) {
  return oauthOptionsResponse(
    request,
    request.nextUrl.searchParams.get("client_id"),
    "POST, OPTIONS",
  );
}
