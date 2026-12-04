import { NextResponse } from "next/server";
import {
  createOAuthAuthorizeUrl,
  type HostedOAuthContext,
} from "./hosted-oauth";

type EnterpriseSignInResult =
  | {
      mfaRequired: true;
      challengeToken: string;
      expiresIn: number;
    }
  | {
      mfaRequired: false;
      session: {
        token: string;
        session: { expiresAt: Date };
      };
    };

function signInUrl(context: HostedOAuthContext, error?: string) {
  const url = new URL("/oauth/sign-in", process.env.NEXT_PUBLIC_APP_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", context.environmentId);
  url.searchParams.set("redirect_uri", context.redirectUri);
  url.searchParams.set("state", context.state);
  url.searchParams.set("code_challenge", context.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (context.scopes.length > 0) {
    url.searchParams.set("scope", context.scopes.join(" "));
  }
  if (error) url.searchParams.set("sso_error", error);
  return url;
}

function redirect(response: NextResponse) {
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export function redirectEnterpriseSsoError(
  context: HostedOAuthContext | null,
  error: string,
) {
  if (!context) {
    const url = new URL("/oauth/sign-in", process.env.NEXT_PUBLIC_APP_URL);
    url.searchParams.set("sso_error", error);
    return redirect(NextResponse.redirect(url, 303));
  }

  return redirect(NextResponse.redirect(signInUrl(context, error), 303));
}

export function completeEnterpriseSsoResponse(
  context: HostedOAuthContext,
  result: EnterpriseSignInResult,
) {
  const isProduction = process.env.NODE_ENV === "production";

  if (result.mfaRequired) {
    const url = signInUrl(context);
    url.searchParams.set("passwordless_mfa", "1");
    const response = NextResponse.redirect(url, 303);
    response.cookies.set({
      name: isProduction
        ? "__Host-knock_mfa_challenge"
        : "knock_mfa_challenge",
      value: result.challengeToken,
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
      maxAge: Math.min(result.expiresIn, 300),
    });

    return redirect(response);
  }

  const response = NextResponse.redirect(createOAuthAuthorizeUrl(context), 303);
  response.cookies.set({
    name: isProduction ? "__Host-knock_session" : "knock_session",
    value: result.session.token,
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    expires: result.session.session.expiresAt,
  });

  return redirect(response);
}
