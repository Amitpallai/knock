import { NextRequest } from "next/server";
import { z } from "zod";
import { verifyEmailAddress } from "@knock/auth-server";
import {
  readSecurityBody,
  resolveSecurityEnvironment,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const environment = await resolveSecurityEnvironment(request);

    if ("response" in environment) {
      return environment.response;
    }

    const body = await readSecurityBody(request, schema);

    if ("response" in body) {
      return body.response;
    }

    const verified = await verifyEmailAddress({
      environmentId: environment.environmentId,
      token: body.data.token,
    });

    if (!verified) {
      return securityJson(
        { error: "This verification link is invalid, expired, or already used." },
        400,
      );
    }

    return securityJson({
      verified: true,
      message: "Your email address has been verified.",
    });
  } catch (error) {
    console.error("[Knock email verification]", error);

    return securityJson(
      { error: "Unable to verify your email. Please try again." },
      500,
    );
  }
}