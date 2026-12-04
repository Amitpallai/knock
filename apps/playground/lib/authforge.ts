import { createKnockNextjs } from "@knock/nextjs";
import { createKnockSessionVerifier } from "@knock/sessions";

export function getKnockConfig() {
  const baseUrl = process.env.Knock_BASE_URL;
  const environmentId = process.env.Knock_ENVIRONMENT_ID;
  const redirectUri = process.env.Knock_REDIRECT_URI;
  const cookieSecret = process.env.Knock_COOKIE_SECRET;

  if (!baseUrl || !environmentId || !redirectUri || !cookieSecret) {
    throw new Error(
      "Set Knock_BASE_URL, Knock_ENVIRONMENT_ID, Knock_REDIRECT_URI, and Knock_COOKIE_SECRET.",
    );
  }

  const base = new URL(baseUrl);
  const redirect = new URL(redirectUri);

  if (
    !["https:", "http:"].includes(base.protocol) ||
    !["https:", "http:"].includes(redirect.protocol)
  ) {
    throw new Error("Invalid Knock URL configuration.");
  }

  if (
    process.env.NODE_ENV === "production" &&
    (base.protocol !== "https:" || redirect.protocol !== "https:")
  ) {
    throw new Error("Production OAuth requires HTTPS.");
  }

  if (cookieSecret.trim().length < 32) {
    throw new Error("Knock_COOKIE_SECRET must contain at least 32 characters.");
  }

  const scopes = (process.env.Knock_SCOPES ?? "")
    .split(/\s+/)
    .filter(Boolean);

  for (const scope of scopes) {
    if (scope !== "profile:read" && scope !== "email:read") {
      throw new Error(`Unsupported Knock scope: ${scope}`);
    }
  }

  if (new Set(scopes).size !== scopes.length) {
    throw new Error("Knock_SCOPES must not contain duplicate scopes.");
  }

  return {
    baseUrl: base.origin,
    environmentId: environmentId.trim(),
    redirectUri: redirect.toString(),
    cookieSecret,
    scopes: scopes as ("profile:read" | "email:read")[],
  };
}

export function getOAuthCookieName() {
  return process.env.NODE_ENV === "production"
    ? "__Host-knock_demo_oauth"
    : "knock_demo_oauth";
}

export function getAccessCookieName() {
  return process.env.NODE_ENV === "production"
    ? "__Host-knock_demo_access"
    : "knock_demo_access";
}

export function getRefreshCookieName() {
  return process.env.NODE_ENV === "production"
    ? "__Host-knock_demo_refresh"
    : "knock_demo_refresh";
}

export function getKnockSdk() {
  const config = getKnockConfig();

  return createKnockNextjs({
    baseUrl: config.baseUrl,
    environmentId: config.environmentId,
    redirectUri: config.redirectUri,
    cookieSecret: config.cookieSecret,
    scopes: config.scopes,
    cookieName: getAccessCookieName(),
    refreshCookieName: getRefreshCookieName(),
    oauthCookieName: getOAuthCookieName(),
    signInUrl: "/api/auth/sign-in",
    afterSignInUrl: "/dashboard",
    afterSignOutUrl: "/",
  });
}

export function getVerifier() {
  const config = getKnockConfig();

  return createKnockSessionVerifier({
    baseUrl: config.baseUrl,
    environmentId: config.environmentId,
  });
}