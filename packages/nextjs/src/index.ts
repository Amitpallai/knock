import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  createKnockSessionVerifier,
  type KnockAccessTokenClaims,
} from "@knock/sessions";
import {
  createKnockOAuthHandlers,
  type KnockOAuthHandlerOptions,
  type KnockOAuthScope,
} from "./oauth-handlers";

export interface CreateKnockNextjsOptions {
  baseUrl: string;
  environmentId: string;
  cookieName?: string;
  signInUrl?: string;

  /** Exact callback URL registered in the Knock dashboard. */
  redirectUri?: string;

  /** Secret used to encrypt the temporary OAuth PKCE cookie (minimum 32 characters). */
  cookieSecret?: string;

  refreshCookieName?: string;
  oauthCookieName?: string;
  scopes?: readonly KnockOAuthScope[];
  afterSignInUrl?: string;
  afterSignOutUrl?: string;
}

export interface KnockSession {
  userId: string;
  sessionId: string;
  scopes: string[];
  expiresAt: Date;
  claims: KnockAccessTokenClaims;
}

export interface KnockUser {
  id: string;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  imageUrl: string | null;
  email?: string | null;
  emailVerified?: boolean;
}

interface VerifiedAuthentication {
  token: string;
  session: KnockSession;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isKnockUser(value: unknown): value is KnockUser {
  if (!isRecord(value)) return false;

  return (
    typeof value.id === "string" &&
    isNullableString(value.firstName) &&
    isNullableString(value.lastName) &&
    isNullableString(value.username) &&
    isNullableString(value.imageUrl) &&
    (value.email === undefined || isNullableString(value.email)) &&
    (value.emailVerified === undefined ||
      typeof value.emailVerified === "boolean")
  );
}

export class KnockApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "KnockApiError";
  }
}

export function createKnockNextjs(
  options: CreateKnockNextjsOptions,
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
  const environmentId = options.environmentId.trim();
  const cookieName =
    options.cookieName ??
    (process.env.NODE_ENV === "production"
      ? "__Host-knock_access_token"
      : "knock_access_token");
  const signInUrl = options.signInUrl ?? "/";

  if (!environmentId || environmentId.length > 200) {
    throw new Error("A valid Knock environment ID is required.");
  }

  if (!cookieName || cookieName.length > 200) {
    throw new Error("A valid access-token cookie name is required.");
  }

  const verifier = createKnockSessionVerifier({
    baseUrl,
    environmentId,
  });

  let oauthHandlers:
    | ReturnType<typeof createKnockOAuthHandlers>
    | undefined;

  function handlers(): ReturnType<typeof createKnockOAuthHandlers> {
    if (!options.redirectUri) {
      throw new Error(
        "Knock redirectUri is required to create OAuth route handlers.",
      );
    }

    if (!options.cookieSecret) {
      throw new Error(
        "Knock cookieSecret is required to create OAuth route handlers.",
      );
    }

    if (!oauthHandlers) {
      const handlerOptions: KnockOAuthHandlerOptions = {
        baseUrl,
        environmentId,
        redirectUri: options.redirectUri,
        cookieSecret: options.cookieSecret,
        cookieName,
        refreshCookieName: options.refreshCookieName,
        oauthCookieName: options.oauthCookieName,
        scopes: options.scopes,
        afterSignInUrl: options.afterSignInUrl,
        afterSignOutUrl: options.afterSignOutUrl,
      };

      oauthHandlers = createKnockOAuthHandlers(handlerOptions);
    }

    return oauthHandlers;
  }

  async function getVerifiedAuthentication(): Promise<VerifiedAuthentication | null> {
    const cookieStore = await cookies();
    const token = cookieStore.get(cookieName)?.value;

    if (!token || token.length > 16_384) {
      return null;
    }

    const claims = await verifier.verifyAccessToken(token);

    if (!claims) {
      return null;
    }

    return {
      token,
      session: {
        userId: claims.sub,
        sessionId: claims.sid,
        scopes: claims.scope ? claims.scope.split(" ") : [],
        expiresAt: new Date(claims.exp * 1000),
        claims,
      },
    };
  }

  async function auth(): Promise<KnockSession | null> {
    const authentication = await getVerifiedAuthentication();
    return authentication?.session ?? null;
  }

  async function getAccessToken(): Promise<string | null> {
    const authentication = await getVerifiedAuthentication();
    return authentication?.token ?? null;
  }

  async function currentUser(): Promise<KnockUser | null> {
    const authentication = await getVerifiedAuthentication();

    if (!authentication) {
      return null;
    }

    if (!authentication.session.scopes.includes("profile:read")) {
      throw new KnockApiError(
        "The access token does not have the profile:read scope.",
        403,
      );
    }

    const endpoint = new URL(
      `/api/v1/public/environments/${encodeURIComponent(environmentId)}/user`,
      baseUrl,
    );

    let response: Response;

    try {
      response = await fetch(endpoint, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${authentication.token}`,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new KnockApiError("Unable to reach the Knock user API.", 503);
    }

    if (!response.ok) {
      throw new KnockApiError(
        `Knock user request failed with status ${response.status}.`,
        response.status,
      );
    }

    let data: unknown;

    try {
      data = await response.json();
    } catch {
      throw new KnockApiError(
        "Knock returned an invalid user response.",
        502,
      );
    }

    if (
      !isRecord(data) ||
      !isKnockUser(data.user)
    ) {
      throw new KnockApiError(
        "Knock returned an invalid user response.",
        502,
      );
    }

    return data.user;
  }

  async function protect(): Promise<KnockSession> {
    const session = await auth();

    if (!session) {
      redirect(signInUrl);
    }

    return session;
  }

  return {
    auth,
    getAccessToken,
    currentUser,
    protect,
    handlers,
  };
}