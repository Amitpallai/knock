import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  findSsoForEmail,
  getOrganizationSsoLoginConfiguration,
} from "@knock/auth-server";
import {
  HostedOAuthRequestError,
  validateHostedOAuthRequest,
} from "@/lib/hosted-oauth";
import { createEnterpriseSsoTransaction } from "@/lib/enterprise-sso-transactions";
import {
  createOidcAuthorizationUrl,
  discoverOidcProvider,
} from "@/lib/enterprise-oidc";
import { createOrganizationSamlClient } from "@/lib/saml-sso";
import { readLimitedRequestText } from "@/lib/read-limited-request-text";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z
  .object({
    email: z.string().trim().email().max(320),
    response_type: z.literal("code"),
    client_id: z.string().min(1).max(200),
    redirect_uri: z.string().min(1).max(2048),
    state: z.string().min(1).max(512),
    code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    code_challenge_method: z.literal("S256"),
    scope: z.string().max(1000).optional(),
  })
  .strict();

function getApplicationOrigin() {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (!configured) {
    throw new Error("The Knock application URL is not configured.");
  }

  const url = new URL(configured);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (process.env.NODE_ENV === "production" && url.protocol !== "https:")
  ) {
    throw new Error("The Knock application URL is invalid.");
  }

  return url.origin;
}

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    },
  );
}

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) {
      return jsonError("Cross-origin SSO requests are not allowed.", 403);
    }

    const rawBody = await readLimitedRequestText(request, 16 * 1024);
    if (rawBody === null) {
      return jsonError("The SSO request body is too large.", 413);
    }

    let value: unknown;
    try {
      value = JSON.parse(rawBody);
    } catch {
      return jsonError("The SSO request body is invalid JSON.", 400);
    }

    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      return jsonError("The SSO request is invalid.", 400);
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

    const resolved = await findSsoForEmail({
      environmentId: context.environmentId,
      email: data.email,
    });
    const connection = resolved?.organization.ssoConnection;

    if (!resolved || !connection?.enabled) {
      return jsonError(
        "No active organization SSO connection was found for this email.",
        404,
      );
    }

    const config = await getOrganizationSsoLoginConfiguration({
      environmentId: context.environmentId,
      organizationId: resolved.organizationId,
    });
    const transaction = await createEnterpriseSsoTransaction({
      organizationId: resolved.organizationId,
      connectionId: config.id,
      protocol: config.protocol,
      domain: resolved.normalizedDomain,
      context,
    });
    const origin = getApplicationOrigin();

    let authorizationUrl: string;
    if (config.protocol === "OIDC") {
      if (
        !config.oidcIssuer ||
        !config.oidcClientId ||
        !config.oidcClientSecret
      ) {
        return jsonError(
          "The organization OIDC connection is incomplete.",
          503,
        );
      }

      const metadata = await discoverOidcProvider(config.oidcIssuer);
      authorizationUrl = createOidcAuthorizationUrl({
        metadata,
        clientId: config.oidcClientId,
        redirectUri: `${origin}/api/v1/oauth/sso/oidc/callback`,
        state: transaction.state,
        nonce: transaction.nonce,
        codeChallenge: transaction.codeChallenge,
      });
    } else {
      if (
        !config.samlEntryPoint ||
        !config.samlIssuer ||
        !config.samlCertificate
      ) {
        return jsonError(
          "The organization SAML connection is incomplete.",
          503,
        );
      }

      const saml = createOrganizationSamlClient({
        organizationId: resolved.organizationId,
        idpIssuer: config.samlIssuer,
        entryPoint: config.samlEntryPoint,
        certificate: config.samlCertificate,
        callbackUrl: `${origin}/api/v1/oauth/sso/saml/callback`,
      });
      authorizationUrl = await saml.getAuthorizeUrlAsync(transaction.state, {});
    }

    return NextResponse.json(
      { redirectTo: authorizationUrl },
      {
        headers: {
          "Cache-Control": "no-store",
          Pragma: "no-cache",
        },
      },
    );
  } catch (error) {
    if (error instanceof HostedOAuthRequestError) {
      return jsonError("The authorization request is invalid or expired.", 400);
    }

    console.error("[Knock enterprise SSO start]", error);
    return jsonError("Organization SSO is temporarily unavailable.", 503);
  }
}
