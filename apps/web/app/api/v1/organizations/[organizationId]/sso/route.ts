import { NextRequest } from "next/server";
import { z } from "zod";
import {
  configureOrganizationSso,
  getOrganizationSsoConfiguration,
} from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { readSecurityBody, securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

const configureSchema = z
  .object({
    protocol: z.enum(["OIDC", "SAML"]),
    enabled: z.boolean(),
    enforceSso: z.boolean(),
    jitProvisioning: z.boolean(),
    oidcIssuer: z.string().trim().min(1).max(2048).optional(),
    oidcClientId: z.string().trim().min(1).max(512).optional(),
    oidcClientSecret: z.string().min(1).max(4096).optional(),
    samlEntryPoint: z.string().trim().min(1).max(2048).optional(),
    samlIssuer: z.string().trim().min(1).max(512).optional(),
    samlCertificate: z.string().trim().min(1).max(16_384).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.protocol === "OIDC" &&
      (!value.oidcIssuer || !value.oidcClientId)
    ) {
      context.addIssue({
        code: "custom",
        message: "An OIDC issuer and client ID are required.",
        path: ["oidcIssuer"],
      });
    }

    if (
      value.protocol === "SAML" &&
      (!value.samlEntryPoint || !value.samlIssuer)
    ) {
      context.addIssue({
        code: "custom",
        message: "A SAML sign-in URL and IdP issuer are required.",
        path: ["samlEntryPoint"],
      });
    }
  });

export async function GET(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const { organizationId } = await context.params;
    const result = await getOrganizationSsoConfiguration({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
    });

    return securityJson(result);
  } catch (error) {
    return organizationErrorResponse(error);
  }
}

export async function PUT(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, true);
    if ("response" in auth) return auth.response;

    const body = await readSecurityBody(request, configureSchema);
    if ("response" in body) return body.response;

    const { organizationId } = await context.params;
    const connection = await configureOrganizationSso({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      ...body.data,
    });

    return securityJson({ success: true, connection });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
