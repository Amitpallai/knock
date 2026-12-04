import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  listCustomerOrganizations,
  OrganizationDirectoryError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import { platformJsonError } from "@/lib/platform-api";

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
}).strict();

const noStoreHeaders = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

function organizationDirectoryErrorResponse(error: unknown) {
  if (!(error instanceof OrganizationDirectoryError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400
    : error.code === "FORBIDDEN" ? 403
    : 404;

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
      return platformJsonError(
        "Invalid organization directory query.",
        400,
      );
    }

    const { environmentId } = await context.params;
    const query = parsed.data;

    const result = await listCustomerOrganizations({
      userId: user.id,
      environmentId,
      page: query.page === undefined ? undefined : Number(query.page),
      pageSize:
        query.pageSize === undefined ? undefined : Number(query.pageSize),
      search: query.search,
    });

    return NextResponse.json(result, { headers: noStoreHeaders });
  } catch (error) {
    const response = organizationDirectoryErrorResponse(error);
    if (response) return response;

    console.error("Customer organization listing failed.");
    return platformJsonError(
      "Unable to load customer organizations.",
      500,
    );
  }
}
