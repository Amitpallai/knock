import { NextResponse } from "next/server";
import { getEnvironmentJwks, SigningKeyError } from "@knock/auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { environmentId } = await context.params;
    const jwks = await getEnvironmentJwks(environmentId);

    return NextResponse.json(jwks, {
      headers: {
        // Keep cached public keys short-lived to limit stale trust after rotation.
        "Cache-Control": "public, max-age=60",
        "Content-Type": "application/jwk-set+json",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof SigningKeyError) {
      const status = error.code === "INVALID_INPUT" ? 400 : 404;
      return NextResponse.json(
        { error: error.message },
        { status, headers: { "Cache-Control": "no-store" } },
      );
    }
    console.error("Public JWKS request failed.");
    return NextResponse.json(
      { error: "Unable to load public signing keys." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}