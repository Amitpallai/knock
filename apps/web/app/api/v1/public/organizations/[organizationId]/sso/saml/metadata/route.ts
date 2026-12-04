import { NextRequest, NextResponse } from "next/server";
import {
  getOrganizationSamlMetadata,
  PublicEnvironmentResolutionError,
  resolvePublicEnvironment,
} from "@knock/auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

function xmlEscape(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function GET(request: NextRequest, context: Context) {
  try {
    const environment = await resolvePublicEnvironment(request.nextUrl.origin);
    const { organizationId } = await context.params;
    const metadata = await getOrganizationSamlMetadata({
      environmentId: environment.environmentId,
      organizationId,
    });
    const acsUrl = new URL(
      "/api/v1/oauth/sso/saml/callback",
      process.env.NEXT_PUBLIC_APP_URL,
    ).toString();
    const entityId = xmlEscape(metadata.entityId);

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entityId}">
  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>
    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${xmlEscape(acsUrl)}" index="0" isDefault="true"/>
  </md:SPSSODescriptor>
</md:EntityDescriptor>`;

    return new NextResponse(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/samlmetadata+xml; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof PublicEnvironmentResolutionError) {
      return NextResponse.json(
        { error: "Application not found." },
        { status: 404 },
      );
    }

    console.error("[Knock SAML metadata]", error);
    return NextResponse.json(
      { error: "Unable to generate SAML metadata." },
      { status: 500 },
    );
  }
}
