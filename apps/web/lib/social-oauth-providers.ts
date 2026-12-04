import { createRemoteJWKSet, jwtVerify } from "jose";
import type { SocialIdentityProvider } from "@knock/auth-server";

const GOOGLE_AUTHORIZATION_ENDPOINT =
  "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT =
  "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);

export interface GoogleSocialProfile {
  providerUserId: string;
  email: string;
  emailVerified: true;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
}

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function getSocialOAuthCallbackUrl(
  provider: SocialIdentityProvider,
): string {
  if (provider !== "google" && provider !== "github") {
    throw new Error("Unsupported social OAuth provider.");
  }

  const configuredBase = requiredEnvironmentVariable("NEXT_PUBLIC_APP_URL");
  let base: URL;

  try {
    base = new URL(configuredBase);
  } catch {
    throw new Error("NEXT_PUBLIC_APP_URL must be a valid absolute URL.");
  }

  const isLocalhost =
    base.hostname === "localhost" ||
    base.hostname === "127.0.0.1" ||
    base.hostname === "[::1]";

  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== "/" ||
    (base.protocol !== "https:" &&
      !(process.env.NODE_ENV !== "production" &&
        base.protocol === "http:" &&
        isLocalhost))
  ) {
    throw new Error("NEXT_PUBLIC_APP_URL must be a trusted HTTPS origin.");
  }

  return new URL(
    `/api/v1/oauth/social/${provider}/callback`,
    base.origin,
  ).toString();
}

export function buildGoogleAuthorizationUrl(input: {
  state: string;
  nonce: string;
  codeChallenge: string;
  redirectUri: string;
}): string {
  const clientId = requiredEnvironmentVariable("GOOGLE_CLIENT_ID");

  if (
    !/^[A-Za-z0-9_-]{43}$/.test(input.state) ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.nonce) ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.codeChallenge)
  ) {
    throw new Error("Invalid Google OAuth transaction parameters.");
  }

  const callback = new URL(input.redirectUri);
  if (
    callback.pathname !== "/api/v1/oauth/social/google/callback" ||
    callback.search ||
    callback.hash ||
    callback.username ||
    callback.password
  ) {
    throw new Error("Invalid Google OAuth callback URL.");
  }

  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");

  return url.toString();
}

export async function exchangeGoogleAuthorizationCode(input: {
  code: string;
  codeVerifier: string;
  nonce: string;
  redirectUri: string;
}): Promise<GoogleSocialProfile> {
  if (
    typeof input.code !== "string" ||
    input.code.length < 1 ||
    input.code.length > 4096 ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.codeVerifier) ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.nonce)
  ) {
    throw new Error("Invalid Google OAuth callback parameters.");
  }

  const clientId = requiredEnvironmentVariable("GOOGLE_CLIENT_ID");
  const clientSecret = requiredEnvironmentVariable("GOOGLE_CLIENT_SECRET");

  const tokenResponse = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: new URLSearchParams({
      code: input.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: "authorization_code",
      code_verifier: input.codeVerifier,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });

  if (!tokenResponse.ok) {
    throw new Error("Google authorization-code exchange failed.");
  }

  const tokenPayload: unknown = await tokenResponse.json();

  if (
    !tokenPayload ||
    typeof tokenPayload !== "object" ||
    !("id_token" in tokenPayload) ||
    typeof tokenPayload.id_token !== "string" ||
    tokenPayload.id_token.length > 16384
  ) {
    throw new Error("Google did not return a valid ID token.");
  }

  const { payload } = await jwtVerify(
    tokenPayload.id_token,
    GOOGLE_JWKS,
    {
      issuer: [
        "https://accounts.google.com",
        "accounts.google.com",
      ],
      audience: clientId,
      algorithms: ["RS256"],
      requiredClaims: ["sub", "iss", "aud", "exp", "iat"],
      clockTolerance: 5,
    },
  );

  if (
    typeof payload.sub !== "string" ||
    !payload.sub ||
    payload.sub.length > 255 ||
    payload.nonce !== input.nonce ||
    typeof payload.email !== "string" ||
    payload.email.length > 320 ||
    payload.email_verified !== true ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email.trim())
  ) {
    throw new Error("Google identity verification failed.");
  }

  const fullName =
    typeof payload.name === "string" ? payload.name.trim() : "";
  const nameParts = fullName ? fullName.split(/\s+/) : [];

  const firstName =
    typeof payload.given_name === "string"
      ? payload.given_name
      : nameParts[0] ?? null;

  const lastName =
    typeof payload.family_name === "string"
      ? payload.family_name
      : nameParts.length > 1
        ? nameParts.slice(1).join(" ")
        : null;

  let imageUrl: string | null = null;
  if (typeof payload.picture === "string") {
    try {
      const picture = new URL(payload.picture);
      if (picture.protocol === "https:") imageUrl = picture.toString();
    } catch {
      imageUrl = null;
    }
  }

  return {
    providerUserId: payload.sub,
    email: payload.email.trim().toLowerCase(),
    emailVerified: true,
    firstName,
    lastName,
    imageUrl,
  };
}
