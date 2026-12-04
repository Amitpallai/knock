import { NextRequest } from "next/server";
import {
  EnterpriseIdentityError,
  getOrganizationSsoLoginConfiguration,
  signInWithEnterpriseIdentity,
} from "@knock/auth-server";
import { restoreHostedOAuthContext } from "@/lib/hosted-oauth";
import { consumeEnterpriseSsoTransaction } from "@/lib/enterprise-sso-transactions";
import { discoverOidcProvider, exchangeOidcCode } from "@/lib/enterprise-oidc";
import {
  completeEnterpriseSsoResponse,
  redirectEnterpriseSsoError,
} from "@/lib/enterprise-sso-callback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const state = request.nextUrl.searchParams.get("state");
  if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state)) {
    return redirectEnterpriseSsoError(null, "invalid_sso_state");
  }

  let transaction;
  try {
    transaction = await consumeEnterpriseSsoTransaction({
      state,
      protocol: "OIDC",
    });
  } catch (error) {
    console.error("[Knock OIDC state]", error);
    return redirectEnterpriseSsoError(null, "sso_unavailable");
  }

  if (!transaction) {
    return redirectEnterpriseSsoError(null, "invalid_or_expired_sso_state");
  }

  let context = null;
  try {
    context = await restoreHostedOAuthContext(transaction.context);

    if (request.nextUrl.searchParams.has("error")) {
      return redirectEnterpriseSsoError(context, "sso_access_denied");
    }

    const code = request.nextUrl.searchParams.get("code");
    if (!code || code.length > 4096) {
      return redirectEnterpriseSsoError(context, "invalid_sso_response");
    }

    const config = await getOrganizationSsoLoginConfiguration({
      environmentId: context.environmentId,
      organizationId: transaction.organizationId,
    });

    if (
      config.id !== transaction.connectionId ||
      config.protocol !== "OIDC" ||
      !config.oidcIssuer ||
      !config.oidcClientId ||
      !config.oidcClientSecret
    ) {
      return redirectEnterpriseSsoError(context, "sso_configuration_changed");
    }

    const origin = request.nextUrl.origin;
    const redirectUri = new URL(
      "/api/v1/oauth/sso/oidc/callback",
      process.env.NEXT_PUBLIC_APP_URL,
    ).toString();
    if (new URL(redirectUri).origin !== origin) {
      return redirectEnterpriseSsoError(context, "sso_unavailable");
    }

    const metadata = await discoverOidcProvider(config.oidcIssuer);
    const profile = await exchangeOidcCode({
      metadata,
      clientId: config.oidcClientId,
      clientSecret: config.oidcClientSecret,
      redirectUri,
      code,
      codeVerifier: transaction.codeVerifier,
      nonce: transaction.nonce,
    });

    if (
      profile.email.trim().toLowerCase().split("@").pop() !== transaction.domain
    ) {
      return redirectEnterpriseSsoError(context, "sso_email_domain_mismatch");
    }

    const result = await signInWithEnterpriseIdentity({
      environmentId: context.environmentId,
      organizationId: transaction.organizationId,
      protocol: "OIDC",
      providerUserId: profile.subject,
      email: profile.email,
      emailVerified: true,
      firstName: profile.firstName,
      lastName: profile.lastName,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
      mfaContext: context,
    });

    return completeEnterpriseSsoResponse(context, result);
  } catch (error) {
    if (error instanceof EnterpriseIdentityError) {
      const code =
        error.code === "USER_DISABLED"
          ? "account_unavailable"
          : error.code === "MEMBERSHIP_REQUIRED" ||
              error.code === "PROVISIONING_DISABLED"
            ? "sso_access_denied"
            : "sso_identity_invalid";
      return redirectEnterpriseSsoError(context, code);
    }

    console.error("[Knock OIDC callback]", error);
    return redirectEnterpriseSsoError(context, "sso_sign_in_failed");
  }
}
