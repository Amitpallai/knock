import { NextRequest } from "next/server";
import {
  EnterpriseIdentityError,
  getOrganizationSsoLoginConfiguration,
  signInWithEnterpriseIdentity,
} from "@knock/auth-server";
import type { Profile } from "@node-saml/node-saml";
import { restoreHostedOAuthContext } from "@/lib/hosted-oauth";
import { consumeEnterpriseSsoTransaction } from "@/lib/enterprise-sso-transactions";
import {
  completeEnterpriseSsoResponse,
  redirectEnterpriseSsoError,
} from "@/lib/enterprise-sso-callback";
import { createOrganizationSamlClient } from "@/lib/saml-sso";
import { readLimitedRequestText } from "@/lib/read-limited-request-text";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 512 * 1024;
const EMAIL_OID = "urn:oid:0.9.2342.19200300.100.1.3";

function claim(profile: Profile, names: string[]) {
  for (const name of names) {
    const value = profile[name];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (Array.isArray(value)) {
      const first = value.find(
        (item): item is string =>
          typeof item === "string" && Boolean(item.trim()),
      );
      if (first) return first.trim();
    }
  }
  return null;
}

function getEmail(profile: Profile) {
  return claim(profile, ["email", "mail", EMAIL_OID]);
}

export async function POST(request: NextRequest) {
  let context = null;
  try {
    if (
      request.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() !== "application/x-www-form-urlencoded"
    ) {
      return redirectEnterpriseSsoError(null, "invalid_sso_response");
    }

    const rawBody = await readLimitedRequestText(request, MAX_BODY_BYTES);
    if (rawBody === null) {
      return redirectEnterpriseSsoError(null, "invalid_sso_response");
    }

    const form = new URLSearchParams(rawBody);
    const stateValues = form.getAll("RelayState");
    const responseValues = form.getAll("SAMLResponse");
    const state = stateValues[0];
    const samlResponse = responseValues[0];

    if (
      stateValues.length !== 1 ||
      responseValues.length !== 1 ||
      !state ||
      !/^[A-Za-z0-9_-]{43}$/.test(state) ||
      !samlResponse ||
      samlResponse.length > MAX_BODY_BYTES
    ) {
      return redirectEnterpriseSsoError(null, "invalid_sso_response");
    }

    const transaction = await consumeEnterpriseSsoTransaction({
      state,
      protocol: "SAML",
    });
    if (!transaction) {
      return redirectEnterpriseSsoError(null, "invalid_or_expired_sso_state");
    }

    context = await restoreHostedOAuthContext(transaction.context);
    const config = await getOrganizationSsoLoginConfiguration({
      environmentId: context.environmentId,
      organizationId: transaction.organizationId,
    });

    if (
      config.id !== transaction.connectionId ||
      config.protocol !== "SAML" ||
      !config.samlEntryPoint ||
      !config.samlIssuer ||
      !config.samlCertificate
    ) {
      return redirectEnterpriseSsoError(context, "sso_configuration_changed");
    }

    const callbackUrl = new URL(
      "/api/v1/oauth/sso/saml/callback",
      process.env.NEXT_PUBLIC_APP_URL,
    ).toString();
    if (new URL(callbackUrl).origin !== request.nextUrl.origin) {
      return redirectEnterpriseSsoError(context, "sso_unavailable");
    }

    const saml = createOrganizationSamlClient({
      organizationId: transaction.organizationId,
      idpIssuer: config.samlIssuer,
      entryPoint: config.samlEntryPoint,
      certificate: config.samlCertificate,
      callbackUrl,
    });
    const verification = await saml.validatePostResponseAsync({
      SAMLResponse: samlResponse,
      RelayState: state,
    });

    if (!verification.profile || verification.loggedOut) {
      return redirectEnterpriseSsoError(context, "sso_identity_invalid");
    }

    const email = getEmail(verification.profile);
    const subject = verification.profile.nameID;

    if (
      !email ||
      !subject ||
      email.toLowerCase().split("@").pop() !== transaction.domain
    ) {
      return redirectEnterpriseSsoError(context, "sso_email_domain_mismatch");
    }

    const result = await signInWithEnterpriseIdentity({
      environmentId: context.environmentId,
      organizationId: transaction.organizationId,
      protocol: "SAML",
      providerUserId: subject,
      email,
      emailVerified: true,
      firstName: claim(verification.profile, ["givenName", "firstName"]),
      lastName: claim(verification.profile, ["sn", "surname", "lastName"]),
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

    console.error("[Knock SAML callback]", error);
    return redirectEnterpriseSsoError(context, "sso_sign_in_failed");
  }
}
