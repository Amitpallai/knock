import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  validateHostedOAuthRequest,
  HostedOAuthRequestError,
} from "@/lib/hosted-oauth";
import {
  createSocialOAuthTransaction,
} from "@/lib/social-oauth-transactions";
import {
  buildGoogleAuthorizationUrl,
  getSocialOAuthCallbackUrl,
} from "@/lib/social-oauth-providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  response_type: z.literal("code"),
  client_id: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(2048),
  state: z.string().min(1).max(512),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  scope: z.string().max(1000).optional(),
}).strict();

function signInError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "Pragma": "no-cache",
      },
    },
  );
}

export async function GET(request: NextRequest) {
  try {
    const raw = Object.fromEntries(request.nextUrl.searchParams.entries());
    const parsed = schema.safeParse(raw);

    if (!parsed.success) {
      return signInError("Invalid social sign-in request.", 400);
    }

    const data = parsed.data;

    const context = await validateHostedOAuthRequest({
      responseType: data.response_type,
      clientId: data.client_id,
      redirectUri: data.redirect_uri,
      state: data.state,
      codeChallenge: data.code_challenge,
      codeChallengeMethod: data.code_challenge_method,
      scope: data.scope,
    });

    const transaction = await createSocialOAuthTransaction({
      provider: "google",
      context,
    });

    const redirectUri = getSocialOAuthCallbackUrl("google");
    const authorizationUrl = buildGoogleAuthorizationUrl({
      state: transaction.state,
      nonce: transaction.authorizationUrlParameters.nonce,
      codeChallenge: transaction.authorizationUrlParameters.codeChallenge,
      redirectUri,
    });

    const response = NextResponse.redirect(authorizationUrl, 302);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  } catch (error) {
    if (error instanceof HostedOAuthRequestError) {
      return signInError(
        "This authorization request is invalid or expired.",
        400,
      );
    }

    console.error("[Knock Google OAuth start]", error);
    return signInError(
      "Google sign-in is temporarily unavailable.",
      503,
    );
  }
}
