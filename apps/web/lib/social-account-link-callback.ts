import { NextRequest, NextResponse } from "next/server";

import {
  RateLimitExceededError,
  SocialAccountLinkingError,
  linkSocialAccountAfterReauthentication,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { consumeSocialAccountLinkTransaction } from "@/lib/social-account-link-transactions";
import {
  exchangeGoogleAuthorizationCode,
  getSocialOAuthCallbackUrl,
} from "@/lib/social-oauth-providers";
import { exchangeGitHubAuthorizationCode } from "@/lib/github-social-oauth";

type Provider = "google" | "github";

function accountUrl(provider: Provider, result: string) {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!baseUrl) throw new Error("Application URL is not configured.");

  const url = new URL("/oauth/account", baseUrl);
  url.searchParams.set("social_link", result);
  return url;
}

function redirect(provider: Provider, result: string) {
  const response = NextResponse.redirect(accountUrl(provider, result), 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function completeSocialAccountLinkCallback(
  request: NextRequest,
  state: string,
  provider: Provider,
): Promise<NextResponse | null> {
  let transaction;

  try {
    transaction = await consumeSocialAccountLinkTransaction({
      state,
      expectedProvider: provider,
    });
  } catch (error) {
    console.error("[Knock social account-link state]", error);
    return redirect(provider, "link_unavailable");
  }

  // No matching link transaction: let the normal sign-in callback handle it.
  if (!transaction) return null;

  try {
    const auth = await authenticateCustomerSession(request, false);

    if (
      "response" in auth ||
      auth.environmentId !== transaction.environmentId ||
      auth.session.userId !== transaction.userId ||
      auth.session.id !== transaction.sessionId
    ) {
      return redirect(provider, "session_required");
    }

    if (request.nextUrl.searchParams.has("error")) {
      return redirect(provider, "link_cancelled");
    }

    const code = request.nextUrl.searchParams.get("code");
    if (!code || code.length > 4096) {
      return redirect(provider, "link_failed");
    }

    const redirectUri = getSocialOAuthCallbackUrl(provider);

    const profile = provider === "google"
      ? await exchangeGoogleAuthorizationCode({
          code,
          codeVerifier: transaction.codeVerifier,
          nonce: transaction.nonce,
          redirectUri,
        })
      : await exchangeGitHubAuthorizationCode({
          code,
          codeVerifier: transaction.codeVerifier,
          redirectUri,
        });

    await linkSocialAccountAfterReauthentication({
      environmentId: transaction.environmentId,
      userId: transaction.userId,
      provider,
      providerUserId: profile.providerUserId,
      email: profile.email,
      emailVerified: profile.emailVerified,
    });

    // Linking must not create a new session or alter the current session cookie.
    return redirect(provider, "linked");
  } catch (error) {
    if (error instanceof SocialAccountLinkingError) {
      const result =
        error.code === "IDENTITY_ALREADY_LINKED" ? "already_linked" :
        error.code === "IDENTITY_CONFLICT" ? "identity_conflict" :
        error.code === "USER_NOT_FOUND" ? "account_unavailable" :
        "link_failed";

      return redirect(provider, result);
    }

    if (error instanceof RateLimitExceededError) {
      return redirect(provider, "rate_limited");
    }

    console.error("[Knock social account-link callback]", error);
    return redirect(provider, "link_failed");
  }
}