import { NextRequest } from "next/server";
import { z } from "zod";
import {
  RateLimitExceededError,
  SocialAccountLinkingError,
  verifySocialAccountPassword,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import {
  readSecurityBody,
  securityJson,
} from "@/lib/account-security-api";
import {
  createSocialAccountLinkTransaction,
} from "@/lib/social-account-link-transactions";
import {
  buildGoogleAuthorizationUrl,
  getSocialOAuthCallbackUrl,
} from "@/lib/social-oauth-providers";
import {
  buildGitHubAuthorizationUrl,
} from "@/lib/github-social-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  password: z.string().min(1).max(1024),
}).strict();

type Provider = "google" | "github";

function getProvider(request: NextRequest): Provider | null {
  const segments = request.nextUrl.pathname.split("/").filter(Boolean);
  const provider = segments.at(-2);

  return provider === "google" || provider === "github"
    ? provider
    : null;
}

function linkingErrorResponse(error: SocialAccountLinkingError) {
  const status =
    error.code === "USER_NOT_FOUND" ? 404 :
    error.code === "INVALID_PASSWORD" ? 401 :
    error.code === "REAUTHENTICATION_REQUIRED" ? 403 :
    error.code === "RATE_LIMITED" ? 429 :
    error.code === "IDENTITY_CONFLICT" ? 409 :
    400;

  return securityJson(
    { error: error.message, code: error.code },
    status,
  );
}

export async function POST(request: NextRequest) {
  const provider = getProvider(request);

  if (!provider) {
    return securityJson({ error: "Unsupported social provider." }, 404);
  }

  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const parsed = await readSecurityBody(request, bodySchema);

    if ("response" in parsed) {
      return parsed.response;
    }

    await verifySocialAccountPassword({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      password: parsed.data.password,
    });

    const transaction = await createSocialAccountLinkTransaction({
      provider,
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      sessionId: auth.session.id,
    });

    const redirectUri = getSocialOAuthCallbackUrl(provider);

    const authorizationUrl =
      provider === "google"
        ? buildGoogleAuthorizationUrl({
            state: transaction.state,
            nonce: transaction.nonce,
            codeChallenge: transaction.codeChallenge,
            redirectUri,
          })
        : buildGitHubAuthorizationUrl({
            state: transaction.state,
            codeChallenge: transaction.codeChallenge,
            redirectUri,
          });

    return securityJson({
      authorizationUrl,
      expiresIn: transaction.expiresIn,
    });
  } catch (error) {
    if (error instanceof SocialAccountLinkingError) {
      return linkingErrorResponse(error);
    }

    if (error instanceof RateLimitExceededError) {
      return securityJson(
        { error: "Too many attempts. Please try again later." },
        429,
      );
    }

    console.error("[Knock social account link start]", error);
    return securityJson(
      { error: "Unable to start social account linking." },
      503,
    );
  }
}