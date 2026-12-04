import { NextRequest } from "next/server";
import { z } from "zod";

import {
  BillingError,
  updateWorkspaceBillingProfile,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import {
  readSecurityBody,
  securityJson,
} from "@/lib/account-security-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const profileSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128),
  billingEmail: z.string().trim().email().max(320).nullable().optional(),
  legalName: z.string().trim().min(1).max(200).nullable().optional(),
  gstin: z.string().trim().max(15).nullable().optional(),
  billingCountry: z.string().trim().length(2).optional(),
  billingAddress: z.record(z.string(), z.unknown()).nullable().optional(),
}).strict().refine(
  (value) => Object.keys(value).some((key) => key !== "workspaceId"),
  { message: "At least one billing profile field must be provided." },
);

function billingErrorStatus(code: BillingError["code"]): number {
  switch (code) {
    case "INVALID_INPUT":
      return 400;
    case "FORBIDDEN":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "PROVIDER_ERROR":
      return 502;
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticateCustomerSession(request, true);

    if ("response" in auth) {
      return auth.response;
    }

    const body = await readSecurityBody(request, profileSchema);

    if ("response" in body) {
      return body.response;
    }

    const profile = await updateWorkspaceBillingProfile({
      ...body.data,
      userId: auth.session.userId,
    } as Parameters<typeof updateWorkspaceBillingProfile>[0]);

    return securityJson({ profile });
  } catch (error) {
    if (error instanceof BillingError) {
      return securityJson(
        { error: error.message, code: error.code },
        billingErrorStatus(error.code),
      );
    }

    console.error("[Knock billing profile] Request failed.");
    return securityJson(
      { error: "Unable to update the billing profile." },
      500,
    );
  }
}