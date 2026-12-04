import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createKnockSessionVerifier } from "@knock/sessions";

export type KnockOAuthScope = "profile:read" | "email:read";

export interface KnockOAuthHandlerOptions {
  baseUrl: string;
  environmentId: string;
  redirectUri: string;
  cookieSecret: string;
  cookieName?: string;
  refreshCookieName?: string;
  oauthCookieName?: string;
  scopes?: readonly KnockOAuthScope[];
  signInPath?: string;
  signUpPath?: string;
  afterSignInUrl?: string;
  afterSignOutUrl?: string;
  fetchTimeoutMs?: number;
}

interface OAuthCookiePayload {
  state: string;
  verifier: string;
  createdAt: number;
}

interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
}

const REFRESH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const MAX_ACCESS_TOKEN_TTL = 300;
const MAX_REFRESH_TOKEN_TTL = 7_776_000;
const OAUTH_COOKIE_TTL = 600;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function encryptCookie(payload: OAuthCookiePayload, secret: string): string {
  const key = createHash("sha256").update(secret, "utf8").digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);

  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

function decryptCookie(value: string, secret: string): OAuthCookiePayload | null {
  try {
    const parts = value.split(".");
    if (parts.length !== 4 || parts[0] !== "v1") return null;

    const ivPart = parts[1];
    const tagPart = parts[2];
    const dataPart = parts[3];

    if (!ivPart || !tagPart || !dataPart) return null;

    const iv = Buffer.from(ivPart, "base64url");
    const tag = Buffer.from(tagPart, "base64url");
    const data = Buffer.from(dataPart, "base64url");

    if (iv.length !== 12 || tag.length !== 16 || data.length === 0) {
      return null;
    }

    const key = createHash("sha256").update(secret, "utf8").digest();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);

    const plaintext = Buffer.concat([
      decipher.update(data),
      decipher.final(),
    ]).toString("utf8");

    const parsed: unknown = JSON.parse(plaintext);
    if (!isRecord(parsed)) return null;
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.verifier !== "string" ||
      typeof parsed.createdAt !== "number"
    ) {
      return null;
    }

    return {
      state: parsed.state,
      verifier: parsed.verifier,
      createdAt: parsed.createdAt,
    };
  } catch {
    return null;
  }
}

function validateTokenResponse(value: unknown): TokenResponse | null {
  if (!isRecord(value)) return null;

  const accessToken = value.access_token;
  const refreshToken = value.refresh_token;
  const expiresIn = value.expires_in;
  const refreshExpiresIn = value.refresh_expires_in;

  if (
    typeof accessToken !== "string" ||
    accessToken.length < 20 ||
    accessToken.length > 16_384 ||
    value.token_type !== "Bearer" ||
    typeof expiresIn !== "number" ||
    !Number.isInteger(expiresIn) ||
    expiresIn < 1 ||
    expiresIn > MAX_ACCESS_TOKEN_TTL ||
    typeof refreshToken !== "string" ||
    !REFRESH_TOKEN_PATTERN.test(refreshToken) ||
    typeof refreshExpiresIn !== "number" ||
    !Number.isInteger(refreshExpiresIn) ||
    refreshExpiresIn < 1 ||
    refreshExpiresIn > MAX_REFRESH_TOKEN_TTL
  ) {
    return null;
  }

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: expiresIn,
    refresh_token: refreshToken,
    refresh_expires_in: refreshExpiresIn,
  };
}

function validatePath(
  value: string,
  label: string,
  baseUrl: string,
): string {
  let target: URL;

  try {
    target = new URL(value, baseUrl);
  } catch {
    throw new Error(`Knock ${label} must be a same-origin path.`);
  }

  if (
    target.origin !== new URL(baseUrl).origin ||
    target.username ||
    target.password ||
    target.search ||
    target.hash
  ) {
    throw new Error(`Knock ${label} must be a same-origin path.`);
  }

  return target.pathname;
}

function safeRedirectTarget(value: string, requestUrl: string): URL {
  const target = new URL(value, requestUrl);
  const requestOrigin = new URL(requestUrl).origin;

  if (target.origin !== requestOrigin) {
    throw new Error("Knock afterSignInUrl must stay on the application origin.");
  }

  return target;
}

function isSameOriginPost(request: NextRequest): boolean {
  const requestOrigin = request.nextUrl.origin;
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const fetchSite = request.headers.get("sec-fetch-site");

  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }

  if (origin) {
    try {
      if (new URL(origin).origin !== requestOrigin) return false;
    } catch {
      return false;
    }
  } else if (referer) {
    try {
      if (new URL(referer).origin !== requestOrigin) return false;
    } catch {
      return false;
    }
  } else {
    return false;
  }

  return true;
}

export function createKnockOAuthHandlers(
  options: KnockOAuthHandlerOptions,
) {
  const parsedBaseUrl = new URL(options.baseUrl);

  if (
    parsedBaseUrl.username ||
    parsedBaseUrl.password ||
    parsedBaseUrl.pathname !== "/" ||
    parsedBaseUrl.search ||
    parsedBaseUrl.hash
  ) {
    throw new Error("Knock baseUrl must be an origin without credentials or a path.");
  }

  const baseUrl = parsedBaseUrl.origin;
  const redirectUri = new URL(options.redirectUri);

  if (
    !["http:", "https:"].includes(redirectUri.protocol) ||
    redirectUri.username ||
    redirectUri.password ||
    redirectUri.hash
  ) {
    throw new Error("Knock redirectUri must use HTTPS or localhost.");
  }
  if (
    redirectUri.protocol === "http:" &&
    redirectUri.hostname !== "localhost" &&
    redirectUri.hostname !== "127.0.0.1" &&
    redirectUri.hostname !== "[::1]"
  ) {
    throw new Error("HTTP redirectUri is only allowed for local development.");
  }
  if (options.cookieSecret.trim().length < 32) {
    throw new Error("Knock cookieSecret must contain at least 32 characters.");
  }

  const environmentId = options.environmentId.trim();
  if (!environmentId) throw new Error("Knock environmentId is required.");

  const secure = process.env.NODE_ENV === "production";
  const cookieName =
    options.cookieName ??
    (secure ? "__Host-knock_access_token" : "knock_access_token");
  const refreshCookieName =
    options.refreshCookieName ?? `${cookieName}_refresh`;
  const oauthCookieName = options.oauthCookieName ?? `${cookieName}_oauth`;
  const signInPath = validatePath(
    options.signInPath ?? "/oauth/sign-in",
    "signInPath",
    baseUrl,
  );
  const signUpPath = validatePath(
    options.signUpPath ?? "/oauth/sign-up",
    "signUpPath",
    baseUrl,
  );
  const afterSignInUrl = options.afterSignInUrl ?? "/";
  const afterSignOutUrl = options.afterSignOutUrl ?? "/";
  const timeoutMs = options.fetchTimeoutMs ?? 10_000;

  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 250 ||
    timeoutMs > 120_000
  ) {
    throw new Error("Knock fetchTimeoutMs must be an integer between 250 and 120000.");
  }

  safeRedirectTarget(afterSignInUrl, redirectUri.toString());
  safeRedirectTarget(afterSignOutUrl, redirectUri.toString());

  if (
    !cookieName ||
    !refreshCookieName ||
    !oauthCookieName ||
    cookieName === refreshCookieName ||
    cookieName === oauthCookieName ||
    refreshCookieName === oauthCookieName
  ) {
    throw new Error("Knock cookie names must be distinct and non-empty.");
  }

  if (
    secure &&
    [cookieName, refreshCookieName, oauthCookieName].some(
      (name) => !name.startsWith("__Host-"),
    )
  ) {
    throw new Error(
      "Production Knock cookies must use the __Host- prefix.",
    );
  }

  const scopes = [...new Set(options.scopes ?? [])];
  if (
    scopes.length !== (options.scopes ?? []).length ||
    scopes.some(
      (scope) => scope !== "profile:read" && scope !== "email:read",
    )
  ) {
    throw new Error("Knock scopes contain an unsupported value.");
  }
  scopes.sort((a, b) =>
    a === b ? 0 : a === "profile:read" ? -1 : 1,
  );

  const verifier = createKnockSessionVerifier({
    baseUrl,
    environmentId,
  });

  const cookieOptions = {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/",
  };

  function clearAuthCookies(response: NextResponse) {
    response.cookies.set(cookieName, "", { ...cookieOptions, maxAge: 0 });
    response.cookies.set(refreshCookieName, "", {
      ...cookieOptions,
      maxAge: 0,
    });
    response.cookies.set(oauthCookieName, "", {
      ...cookieOptions,
      maxAge: 0,
    });
  }

  function failureRedirect(error: string, request: NextRequest): NextResponse {
    const target = safeRedirectTarget(afterSignInUrl, request.url);
    target.searchParams.set("knock_error", error);
    return NextResponse.redirect(target, 303);
  }

  async function readJson(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  async function requestToken(
    body: Record<string, string>,
  ): Promise<TokenResponse | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}/api/v1/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status >= 500) {
          throw new Error("Knock is temporarily unavailable.");
        }

        return null;
      }

      const tokenResult = validateTokenResponse(await readJson(response));

      if (!tokenResult) {
        throw new Error("Knock returned an invalid token response.");
      }

      return tokenResult;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function beginOAuth(
    request: NextRequest,
    screen: "sign-in" | "sign-up",
  ): Promise<NextResponse> {
    const state = randomBytes(32).toString("base64url");
    const verifierValue = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256")
      .update(verifierValue)
      .digest("base64url");

    const authorizeUrl = new URL(
      screen === "sign-up" ? signUpPath : signInPath,
      baseUrl,
    );

    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("client_id", environmentId);
    authorizeUrl.searchParams.set("redirect_uri", redirectUri.toString());
    authorizeUrl.searchParams.set("state", state);
    authorizeUrl.searchParams.set("code_challenge", challenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");

    if (scopes.length > 0) {
      authorizeUrl.searchParams.set("scope", scopes.join(" "));
    }

    const response = NextResponse.redirect(authorizeUrl, 303);
    response.cookies.set(
      oauthCookieName,
      encryptCookie(
        { state, verifier: verifierValue, createdAt: Date.now() },
        options.cookieSecret,
      ),
      { ...cookieOptions, maxAge: OAUTH_COOKIE_TTL },
    );

    return response;
  }

  async function signIn(request: NextRequest) {
    return beginOAuth(request, "sign-in");
  }

  async function signUp(request: NextRequest) {
    return beginOAuth(request, "sign-up");
  }

  async function callback(request: NextRequest) {
    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    const returnedState = url.searchParams.get("state");
    const providerError = url.searchParams.get("error");
    const oauthCookie = request.cookies.get(oauthCookieName)?.value;

    const response = failureRedirect(
      providerError === "access_denied" ? "access_denied" : "oauth_failed",
      request,
    );

    response.cookies.set(oauthCookieName, "", {
      ...cookieOptions,
      maxAge: 0,
    });

    if (!code || !returnedState || !oauthCookie || providerError) {
      return response;
    }

    const payload = decryptCookie(oauthCookie, options.cookieSecret);
    const age = payload ? Date.now() - payload.createdAt : Number.POSITIVE_INFINITY;

    if (
      !payload ||
      !safeEqual(payload.state, returnedState) ||
      age < 0 ||
      age > OAUTH_COOKIE_TTL * 1000
    ) {
      return response;
    }

    try {
      const tokenResult = await requestToken({
        grant_type: "authorization_code",
        client_id: environmentId,
        code,
        redirect_uri: redirectUri.toString(),
        code_verifier: payload.verifier,
      });

      if (!tokenResult) return response;

      const verified = await verifier.verifyAccessToken(
        tokenResult.access_token,
      );
      if (!verified) return response;

      const success = NextResponse.redirect(
        safeRedirectTarget(afterSignInUrl, request.url),
        303,
      );
      success.cookies.set(cookieName, tokenResult.access_token, {
        ...cookieOptions,
        maxAge: tokenResult.expires_in,
      });
      success.cookies.set(refreshCookieName, tokenResult.refresh_token, {
        ...cookieOptions,
        maxAge: tokenResult.refresh_expires_in,
      });
      success.cookies.set(oauthCookieName, "", {
        ...cookieOptions,
        maxAge: 0,
      });

      return success;
    } catch {
      return response;
    }
  }

  async function refresh(request: NextRequest) {
    if (!isSameOriginPost(request)) {
      return NextResponse.json(
        { error: "Cross-origin request rejected." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const refreshToken = request.cookies.get(refreshCookieName)?.value;

    if (!refreshToken || !REFRESH_TOKEN_PATTERN.test(refreshToken)) {
      const response = failureRedirect("session_expired", request);
      clearAuthCookies(response);
      return response;
    }

    try {
      const tokenResult = await requestToken({
        grant_type: "refresh_token",
        client_id: environmentId,
        refresh_token: refreshToken,
      });

      if (!tokenResult) {
        const response = failureRedirect("refresh_failed", request);
        clearAuthCookies(response);
        return response;
      }

      const verified = await verifier.verifyAccessToken(
        tokenResult.access_token,
      );
      if (!verified) {
        const response = failureRedirect("refresh_failed", request);
        clearAuthCookies(response);
        return response;
      }

      const response = NextResponse.redirect(
        safeRedirectTarget(afterSignInUrl, request.url),
        303,
      );
      response.cookies.set(cookieName, tokenResult.access_token, {
        ...cookieOptions,
        maxAge: tokenResult.expires_in,
      });
      response.cookies.set(refreshCookieName, tokenResult.refresh_token, {
        ...cookieOptions,
        maxAge: tokenResult.refresh_expires_in,
      });

      return response;
    } catch {
      // Preserve the existing cookies on a temporary network/server failure.
      return failureRedirect("refresh_unavailable", request);
    }
  }

  async function signOut(request: NextRequest) {
    if (!isSameOriginPost(request)) {
      return NextResponse.json(
        { error: "Cross-origin request rejected." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }

    const refreshToken = request.cookies.get(refreshCookieName)?.value;

    if (refreshToken && REFRESH_TOKEN_PATTERN.test(refreshToken)) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5_000);

      try {
        await fetch(`${baseUrl}/api/v1/oauth/revoke`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_id: environmentId,
            token: refreshToken,
            token_type_hint: "refresh_token",
          }),
          cache: "no-store",
          signal: controller.signal,
        });
      } catch {
        // Local sign-out must still clear the browser cookies.
      } finally {
        clearTimeout(timeout);
      }
    }

    const response = NextResponse.redirect(
      safeRedirectTarget(afterSignOutUrl, request.url),
      303,
    );
    clearAuthCookies(response);
    return response;
  }

  return {
    signIn: { GET: signIn },
    signUp: { GET: signUp },
    callback: { GET: callback },
    refresh: { POST: refresh },
    signOut: { POST: signOut },
  };
}