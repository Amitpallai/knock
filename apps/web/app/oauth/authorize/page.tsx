import { cookies } from "next/headers";
import OAuthConsentForm from "./consent-form";
import { redirect } from "next/navigation";

import { validateSession } from "@knock/auth-server";

import {
  validateHostedOAuthRequest,
  type HostedOAuthRequest,
} from "@/lib/hosted-oauth";

import { isEmailVerificationRequired } from "@/lib/email-verification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function getRequest(params: SearchParams): HostedOAuthRequest {
  return {
    responseType: single(params.response_type) ?? "",
    clientId: single(params.client_id) ?? "",
    redirectUri: single(params.redirect_uri) ?? "",
    state: single(params.state) ?? "",
    codeChallenge: single(params.code_challenge) ?? "",
    codeChallengeMethod: single(params.code_challenge_method) ?? "",
    scope: single(params.scope),
  };
}

export default async function OAuthAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const request = getRequest(params);

  let context;

  try {
    context = await validateHostedOAuthRequest(request);
  } catch {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 text-white">
        <div className="max-w-md rounded-2xl border border-red-500/20 bg-white/5 p-8">
          <h1 className="text-xl font-semibold">
            Invalid authorization request
          </h1>
          <p className="mt-3 text-sm text-zinc-400">
            This application or callback URL is not authorized. Return to
            the application and try again.
          </p>
        </div>
      </main>
    );
  }

  const cookieStore = await cookies();
  const isProduction = process.env.NODE_ENV === "production";

  const sessionToken = cookieStore.get(
    isProduction ? "__Host-knock_session" : "knock_session",
  )?.value;

  if (!sessionToken) {
    redirect(createOAuthSignInUrl(request));
  }

  const session = await validateSession(
    sessionToken,
    context.environmentId,
  );

  if (!session) {
    redirect(createOAuthSignInUrl(request));
  }

  if (isEmailVerificationRequired(session.user.email, session.user.emailVerifiedAt)) {
    const returnTo = createOAuthAuthorizePageUrl(request);
    redirect(`/oauth/verify-email?returnTo=${encodeURIComponent(returnTo)}`);
  }

  return (
    <OAuthConsentForm
      applicationName={context.applicationName}
      scopes={context.scopes}
      params={{
        response_type: "code",
        client_id: context.environmentId,
        redirect_uri: context.redirectUri,
        state: context.state,
        code_challenge: context.codeChallenge,
        code_challenge_method: "S256",
        ...(context.scopes.length > 0
          ? { scope: context.scopes.join(" ") }
          : {}),
      }}
    />
  );
}

function createOAuthAuthorizePageUrl(request: HostedOAuthRequest): string {
  const query = new URLSearchParams({
    response_type: request.responseType,
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    state: request.state,
    code_challenge: request.codeChallenge,
    code_challenge_method: request.codeChallengeMethod,
  });

  if (request.scope !== undefined) {
    query.set("scope", request.scope);
  }

  return `/oauth/authorize?${query.toString()}`;
}

function createOAuthSignInUrl(request: HostedOAuthRequest): string {
  const query = new URLSearchParams({
    response_type: request.responseType,
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    state: request.state,
    code_challenge: request.codeChallenge,
    code_challenge_method: request.codeChallengeMethod,
  });

  if (request.scope !== undefined) {
    query.set("scope", request.scope);
  }

  return `/oauth/sign-in?${query.toString()}`;
}