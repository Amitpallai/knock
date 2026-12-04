import { NextRequest, NextResponse } from "next/server";

import { completeSocialAccountLinkCallback } from "@/lib/social-account-link-callback";

import {
  RateLimitExceededError,
  OrganizationSsoError,
  SocialIdentityError,
  signInWithSocialIdentity,
} from "@knock/auth-server";

import {
  consumeSocialOAuthTransaction,
} from "@/lib/social-oauth-transactions";
import {
  exchangeGitHubAuthorizationCode,
} from "@/lib/github-social-oauth";
import {
  getSocialOAuthCallbackUrl,
} from "@/lib/social-oauth-providers";
import {
  createOAuthAuthorizeUrl,
} from "@/lib/hosted-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MFA_COOKIE = "knock_social_mfa";

function signInUrl(
  context?: {
    environmentId: string;
    redirectUri: string;
    state: string;
    codeChallenge: string;
    scopes: string[];
  },
  error = "github_sign_in_failed",
): URL {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL;

  if (!baseUrl) {
    throw new Error("Application URL is not configured.");
  }

  const url = new URL("/oauth/sign-in", baseUrl);

  if (context) {
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", context.environmentId);
    url.searchParams.set("redirect_uri", context.redirectUri);
    url.searchParams.set("state", context.state);
    url.searchParams.set("code_challenge", context.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");

    if (context.scopes.length > 0) {
      url.searchParams.set("scope", context.scopes.join(" "));
    }
  }

  if (error === "social_mfa_required") {
    url.searchParams.set("social_mfa", "1");
  }

  url.searchParams.set("social_error", error);
  return url;
}

function redirectToSignIn(
  context?: {
    environmentId: string;
    redirectUri: string;
    state: string;
    codeChallenge: string;
    scopes: string[];
  },
  error = "github_sign_in_failed",
) {
  const response = NextResponse.redirect(signInUrl(context, error), 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET(request: NextRequest) {
  const state = request.nextUrl.searchParams.get("state");

  if (!state || state.length > 128) {
    return redirectToSignIn(undefined, "invalid_social_state");
  }

  let transaction;

  try {
    transaction = await consumeSocialOAuthTransaction({
      state,
      expectedProvider: "github",
    });
  } catch (error) {
    console.error("[Knock GitHub OAuth state]", error);
    return redirectToSignIn(undefined, "social_sign_in_unavailable");
  }

  if (!transaction) {
    const linkResponse = await completeSocialAccountLinkCallback(
      request,
      state,
      "github",
    );

    if (linkResponse) return linkResponse;

    return redirectToSignIn(undefined, "invalid_or_expired_social_state");
  }

  const context = transaction.context;

  const safeContext = {
    environmentId: context.environmentId,
    redirectUri: context.redirectUri,
    state: context.state,
    codeChallenge: context.codeChallenge,
    scopes: context.scopes,
  };

  const providerError = request.nextUrl.searchParams.get("error");

  if (providerError) {
    return redirectToSignIn(safeContext, "github_access_denied");
  }

  const code = request.nextUrl.searchParams.get("code");

  if (!code || code.length > 4096) {
    return redirectToSignIn(safeContext, "invalid_github_response");
  }

  try {
    const redirectUri = getSocialOAuthCallbackUrl("github");

    const profile = await exchangeGitHubAuthorizationCode({
      code,
      codeVerifier: transaction.codeVerifier,
      redirectUri,
    });

    const result = await signInWithSocialIdentity({
      environmentId: context.environmentId,
      provider: "github",
      providerUserId: profile.providerUserId,
      email: profile.email,
      emailVerified: profile.emailVerified,
      firstName: profile.firstName,
      lastName: profile.lastName,
      imageUrl: profile.imageUrl,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
      mfaContext: context,
    });

    const isProduction = process.env.NODE_ENV === "production";

    if (result.mfaRequired) {
      const response = NextResponse.redirect(
        signInUrl(safeContext, "social_mfa_required"),
        303,
      );

      response.cookies.set({
        name: MFA_COOKIE,
        value: result.challengeToken,
        httpOnly: true,
        secure: isProduction,
        sameSite: "lax",
        path: "/",
        maxAge: Math.min(result.expiresIn, 300),
      });

      response.headers.set("Cache-Control", "no-store");
      response.headers.set("Referrer-Policy", "no-referrer");
      return response;
    }

    const response = NextResponse.redirect(
      createOAuthAuthorizeUrl(context),
      303,
    );

    response.cookies.set({
      name: isProduction
        ? "__Host-knock_session"
        : "knock_session",
      value: result.session.token,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      expires: result.session.session.expiresAt,
    });

    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (error) {
    if (error instanceof OrganizationSsoError && error.code === "SSO_REQUIRED") {
      return redirectToSignIn(safeContext, "sso_required");
    }

    if (error instanceof SocialIdentityError) {
      const mapped =
        error.code === "ACCOUNT_LINK_REQUIRED" ? "account_link_required" :
        error.code === "USER_DISABLED" ? "account_unavailable" :
        error.code === "IDENTITY_CONFLICT" ? "identity_conflict" :
        "social_identity_invalid";

      return redirectToSignIn(safeContext, mapped);
    }

    if (error instanceof RateLimitExceededError) {
      return redirectToSignIn(safeContext, "social_rate_limited");
    }

    console.error("[Knock GitHub OAuth callback]", error);
    return redirectToSignIn(safeContext, "github_sign_in_failed");
  }
}
