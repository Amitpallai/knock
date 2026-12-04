import { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { listOrganizationAuditHistory } from "@knock/auth-server";
import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { securityJson } from "@/lib/account-security-api";
import { organizationErrorResponse } from "@/lib/organization-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string }> };

function csvCell(value: string): string {
  const safeValue = /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest, context: Context) {
  try {
    const auth = await authenticateCustomerSession(request, false);
    if ("response" in auth) return auth.response;

    const rawLimit = request.nextUrl.searchParams.get("limit");
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    const format = request.nextUrl.searchParams.get("format") ?? "json";
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return securityJson({ error: "Limit must be between 1 and 100." }, 400);
    }
    if (format !== "json" && format !== "csv") {
      return securityJson({ error: "Format must be json or csv." }, 400);
    }

    const { organizationId } = await context.params;
    const events = await listOrganizationAuditHistory({
      environmentId: auth.environmentId,
      organizationId,
      userId: auth.session.userId,
      limit,
    });

    if (format === "csv") {
      const rows = [
        ["id", "createdAt", "actorUserId", "action", "metadata"],
        ...events.map((event) => [
          event.id,
          event.createdAt.toISOString(),
          event.actorUserId ?? "",
          event.action,
          JSON.stringify(event.metadata ?? {}),
        ]),
      ];
      const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition":
            'attachment; filename="organization-audit.csv"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return securityJson({ events });
  } catch (error) {
    return organizationErrorResponse(error);
  }
}
