import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  listCustomerUsers,
  setCustomerUserDisabledState,
  UserDirectoryError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  platformBodyErrorResponse,
  platformJsonError,
  PLATFORM_NO_STORE_HEADERS,
  readPlatformJsonBody,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string }>;
};

const querySchema = z.object({
  page: z.string()
    .regex(/^[1-9]\d*$/)
    .refine((value) => Number.isSafeInteger(Number(value)))
    .optional(),
  pageSize: z.string()
    .regex(/^[1-9]\d*$/)
    .refine((value) => Number.isSafeInteger(Number(value)))
    .refine((value) => Number(value) <= 100)
    .optional(),
  search: z.string().max(200).optional(),
  status: z.enum([
    "all",
    "active",
    "disabled",
    "verified",
    "unverified",
    "deleted",
  ]).optional(),
}).strict();

function userDirectoryErrorResponse(error: unknown) {
  if (!(error instanceof UserDirectoryError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400
    : error.code === "FORBIDDEN" ? 403
    : error.code === "NOT_FOUND" ? 404
    : 409;

  return platformJsonError(error.message, status);
}

export async function GET(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const params = Object.fromEntries(
      request.nextUrl.searchParams.entries(),
    );
    const parsed = querySchema.safeParse(params);

    if (!parsed.success) {
      return platformJsonError("Invalid user directory query.", 400);
    }

    const { environmentId } = await context.params;
    const query = parsed.data;

    const result = await listCustomerUsers({
      userId: user.id,
      environmentId,
      page: query.page === undefined ? undefined : Number(query.page),
      pageSize:
        query.pageSize === undefined ? undefined : Number(query.pageSize),
      search: query.search,
      status: query.status,
    });

    return NextResponse.json(result, { headers: PLATFORM_NO_STORE_HEADERS });
  } catch (error) {
    const response = userDirectoryErrorResponse(error);
    if (response) return response;

    console.error("Customer user listing failed.");
    return platformJsonError("Unable to load customer users.", 500);
  }
}



const updateUserSchema = z.object({
  userId: z.string().trim().min(1).max(128),
  disabled: z.boolean(),
}).strict();

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    const origin = request.headers.get("origin");
    if (!origin || origin !== request.nextUrl.origin) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();

    if (!user) {
      return platformJsonError("Authentication required.", 401);
    }

    const body = await readPlatformJsonBody(request);
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return platformJsonError("Invalid customer account update.", 400);
    }

    const { environmentId } = await context.params;
    const result = await setCustomerUserDisabledState({
      userId: user.id,
      environmentId,
      targetUserId: parsed.data.userId,
      disabled: parsed.data.disabled,
      userAgent: request.headers.get("user-agent"),
    });

    return NextResponse.json(result, { headers: PLATFORM_NO_STORE_HEADERS });
  } catch (error) {
    const bodyError = platformBodyErrorResponse(error);
    if (bodyError) return bodyError;
    const response = userDirectoryErrorResponse(error);
    if (response) return response;

    console.error("Customer account update failed.");
    return platformJsonError("Unable to update customer account.", 500);
  }
}