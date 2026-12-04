import { NextRequest } from "next/server";
import { z } from "zod";
import {
  PasskeyError,
  RateLimitExceededError,
  startPasskeyAuthentication,
} from "@knock/auth-server";
import {
  validateHostedOAuthRequest,
  HostedOAuthRequestError,
} from "@/lib/hosted-oauth";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z
  .object({
    response_type: z.literal("code"),
    client_id: z.string().min(1).max(200),
    redirect_uri: z.string().min(1).max(2048),
    state: z.string().min(1).max(512),
    code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    code_challenge_method: z.literal("S256"),
    scope: z.string().max(1000).optional(),
  })
  .strict();

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return securityJson(
        { error: "Cross-origin sign-in requests are not allowed." },
        403,
      );
    }

    const body = await readSecurityBody(request, schema);

    if ("response" in body) {
      return body.response;
    }

    const data = body.data;
    const context = await validateHostedOAuthRequest({
      responseType: data.response_type,
      clientId: data.client_id,
      redirectUri: data.redirect_uri,
      state: data.state,
      codeChallenge: data.code_challenge,
      codeChallengeMethod: data.code_challenge_method,
      scope: data.scope,
    });

    return securityJson(
      await startPasskeyAuthentication({
        environmentId: context.environmentId,
        context,
        origin: request.nextUrl.origin,
        ipAddress: request.headers
          .get("x-forwarded-for")
          ?.split(",")[0]
          ?.trim(),
      }),
    );
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return securityJson(
        { error: "Too many passkey attempts. Please try again later." },
        429,
      );
    }

    if (error instanceof PasskeyError) {
      const status =
        error.code === "CONFIGURATION"
          ? 503
          : error.code === "RATE_LIMITED"
            ? 429
            : 400;
      return securityJson({ error: error.message, code: error.code }, status);
    }

    if (error instanceof HostedOAuthRequestError) {
      return securityJson(
        { error: "The authorization request is invalid or expired." },
        400,
      );
    }

    console.error("[Knock passkey options]", error);
    return securityJson({ error: "Unable to start passkey sign-in." }, 500);
  }
}
