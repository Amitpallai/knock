import { NextRequest } from "next/server";
import { z } from "zod";
import {
  PasskeyError,
  OrganizationSsoError,
  verifyPasskeyAuthentication,
} from "@knock/auth-server";
import {
  createOAuthAuthenticationResponse,
  HostedOAuthRequestError,
  restoreHostedOAuthContext,
} from "@/lib/hosted-oauth";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const responseSchema = z
  .object({
    id: z.string().min(1).max(1024),
    rawId: z.string().min(1).max(1024),
    type: z.literal("public-key"),
    response: z
      .object({
        clientDataJSON: z.string().max(32_768),
        authenticatorData: z.string().max(32_768),
        signature: z.string().max(32_768),
        userHandle: z.string().max(1024).optional(),
      })
      .strict(),
    authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
    clientExtensionResults: z.record(z.string(), z.unknown()),
  })
  .strict();

const schema = z
  .object({
    requestId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    response: responseSchema,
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

    const result = await verifyPasskeyAuthentication({
      requestId: body.data.requestId,
      response: body.data.response,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(),
      userAgent: request.headers.get("user-agent")?.slice(0, 512) || undefined,
    });

    const context = await restoreHostedOAuthContext(result.context);

    return createOAuthAuthenticationResponse(context, result);
  } catch (error) {
    if (error instanceof PasskeyError) {
      const status =
        error.code === "CONFIGURATION"
          ? 503
          : error.code === "RATE_LIMITED"
            ? 429
            : error.code === "INVALID_RESPONSE"
              ? 401
              : 400;
      return securityJson({ error: error.message, code: error.code }, status);
    }

    if (error instanceof OrganizationSsoError && error.code === "SSO_REQUIRED") {
      return securityJson(
        { error: error.message, code: error.code },
        403,
      );
    }

    if (error instanceof HostedOAuthRequestError) {
      return securityJson(
        { error: "The authorization request is invalid or expired." },
        400,
      );
    }

    console.error("[Knock passkey verification]", error);
    return securityJson({ error: "Unable to complete passkey sign-in." }, 500);
  }
}
