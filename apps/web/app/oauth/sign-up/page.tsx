import {
  validateHostedOAuthRequest,
  type HostedOAuthRequest,
} from "@/lib/hosted-oauth";

import OAuthSignUpForm from "./sign-up-form";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export default async function OAuthSignUpPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;

  const request: HostedOAuthRequest = {
    responseType: single(params.response_type) ?? "",
    clientId: single(params.client_id) ?? "",
    redirectUri: single(params.redirect_uri) ?? "",
    state: single(params.state) ?? "",
    codeChallenge: single(params.code_challenge) ?? "",
    codeChallengeMethod: single(params.code_challenge_method) ?? "",
    scope: single(params.scope),
  };

  let context;

  try {
    context = await validateHostedOAuthRequest(request);
  } catch {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 text-white">
        <div className="max-w-md rounded-2xl border border-red-500/20 bg-white/5 p-8">
          <h1 className="text-xl font-semibold">Invalid sign-up request</h1>
          <p className="mt-3 text-sm text-zinc-400">
            The application or callback URL is not authorized. Return to the application and try again.
          </p>
        </div>
      </main>
    );
  }

  return (
    <OAuthSignUpForm
      applicationName={context.applicationName}
      params={{
        response_type: request.responseType,
        client_id: request.clientId,
        redirect_uri: request.redirectUri,
        state: request.state,
        code_challenge: request.codeChallenge,
        code_challenge_method: request.codeChallengeMethod,
        ...(request.scope ? { scope: request.scope } : {}),
      }}
    />
  );
}