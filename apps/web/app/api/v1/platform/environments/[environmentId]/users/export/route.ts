import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  CustomerUserManagementError,
  exportCustomerUsers,
} from "@knock/auth-server";
import {
  platformJsonError,
  PLATFORM_NO_STORE_HEADERS,
} from "@/lib/platform-api";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ environmentId: string }>;
};

const querySchema = z.object({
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

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const parsed = querySchema.safeParse(
      Object.fromEntries(request.nextUrl.searchParams.entries()),
    );
    if (!parsed.success) {
      return platformJsonError("Invalid customer export query.", 400);
    }

    const { environmentId } = await context.params;
    const users = await exportCustomerUsers({
      actorPlatformUserId: user.id,
      environmentId,
      search: parsed.data.search,
      status: parsed.data.status,
    });

    const columns = [
      "id",
      "email",
      "username",
      "firstName",
      "lastName",
      "imageUrl",
      "emailVerifiedAt",
      "disabledAt",
      "deletedAt",
      "createdAt",
      "updatedAt",
    ] as const;
    const rows = [
      columns.map(csvCell).join(","),
      ...users.map((customer) =>
        columns.map((column) => csvCell(customer[column])).join(","),
      ),
    ];

    return new NextResponse(rows.join("\r\n"), {
      headers: {
        ...PLATFORM_NO_STORE_HEADERS,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="knock-customers.csv"',
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof CustomerUserManagementError) {
      const status =
        error.code === "INVALID_INPUT" ? 400
        : error.code === "FORBIDDEN" ? 403
        : error.code === "NOT_FOUND" ? 404
        : error.code === "EXPORT_LIMIT" ? 413
        : 409;
      return platformJsonError(error.message, status);
    }

    console.error("Customer user export failed.");
    return platformJsonError("Unable to export customer users.", 500);
  }
}
