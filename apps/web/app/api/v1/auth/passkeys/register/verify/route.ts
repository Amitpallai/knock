import { NextRequest } from "next/server";
import { z } from "zod";
import {
  PasskeyError,
  verifyPasskeyRegistration,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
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
        attestationObject: z.string().max(65_536),
        transports: z.array(z.string().max(32)).max(8).optional(),
        authenticatorData: z.string().max(32_768).optional(),
        publicKey: z.string().max(32_768).optional(),
        publicKeyAlgorithm: z.number().int().optional(),
      })
      .strict(),
    authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
    clientExtensionResults: z.record(z.string(), z.unknown()),
  })
  .strict();

const schema = z
  .object({
    requestId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    name: z.string().trim().max(100).optional(),
    response: responseSchema,
  })
  .strict();

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const body = await readSecurityBody(request, schema);

    if ("response" in body) {
      return body.response;
    }

    const passkey = await verifyPasskeyRegistration({
      environmentId: auth.environmentId,
      userId: auth.session.userId,
      requestId: body.data.requestId,
      response: body.data.response,
      name: body.data.name,
    });

    return securityJson({ passkey }, 201);
  } catch (error) {
    if (error instanceof PasskeyError) {
      const status =
        error.code === "CONFIGURATION"
          ? 503
          : error.code === "RATE_LIMITED"
            ? 429
            : error.code === "USER_NOT_FOUND"
              ? 404
              : error.code === "ALREADY_REGISTERED"
                ? 409
                : error.code === "INVALID_RESPONSE"
                  ? 400
                  : 400;
      return securityJson({ error: error.message, code: error.code }, status);
    }

    console.error("[Knock passkey registration verification]", error);
    return securityJson(
      { error: "Unable to complete passkey registration." },
      500,
    );
  }
}
