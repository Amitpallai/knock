import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  ServiceAccountError,
  createServiceAccount,
  listServiceAccounts,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformBodyErrorResponse,
  platformJsonError,
  readPlatformJsonBody,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string }>;
};

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  scopes: z.array(z.enum(["profile:read", "email:read"])).max(2).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
}).strict();

function serviceAccountErrorResponse(error: unknown) {
  if (!(error instanceof ServiceAccountError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400
    : error.code === "FORBIDDEN" ? 403
    : error.code === "INVALID_CREDENTIALS" ? 401
    : 404;

  return platformJsonError(error.message, status);
}

const noStoreHeaders = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

export async function GET(
  _request: NextRequest,
  context: RouteContext,
) {
  try {
    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const { environmentId } = await context.params;
    const result = await listServiceAccounts({
      userId: user.id,
      environmentId,
    });

    return NextResponse.json(result, { headers: noStoreHeaders });
  } catch (error) {
    const response = serviceAccountErrorResponse(error);
    if (response) return response;

    console.error("Service account listing failed.");
    return platformJsonError("Unable to load service accounts.", 500);
  }
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const body = await readPlatformJsonBody(request);
    const parsed = createSchema.safeParse(body);

    if (!parsed.success) {
      return platformJsonError("Invalid service account details.", 400);
    }

    const { environmentId } = await context.params;
    const result = await createServiceAccount({
      userId: user.id,
      environmentId,
      name: parsed.data.name,
      scopes: parsed.data.scopes,
      expiresAt: parsed.data.expiresAt,
    });

    return NextResponse.json(result, {
      status: 201,
      headers: noStoreHeaders,
    });
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;

    const response = serviceAccountErrorResponse(error);
    if (response) return response;

    console.error("Service account creation failed.");
    return platformJsonError("Unable to create service account.", 500);
  }
}