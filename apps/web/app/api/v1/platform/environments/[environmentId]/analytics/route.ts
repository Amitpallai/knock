import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthenticationAnalyticsError,
  getAuthenticationAnalytics,
  updateAnalyticsRetention,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
  readPlatformJsonBody,
} from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ environmentId: string }> };

const retentionSchema = z
  .object({ retentionDays: z.number().int().min(30).max(365) })
  .strict();

function errorResponse(error: unknown) {
  if (!(error instanceof AuthenticationAnalyticsError)) return null;

  const status =
    error.code === "INVALID_INPUT" ? 400 :
    error.code === "FORBIDDEN" ? 403 : 404;

  return platformJsonError(error.message, status);
}

function csvCell(value: string | number) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest, context: Context) {
  try {
    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId } = await context.params;
    const rawDays = request.nextUrl.searchParams.get("days");
    const days = rawDays === null ? undefined : Number(rawDays);
    const analytics = await getAuthenticationAnalytics({
      userId: user.id,
      environmentId,
      ...(days === undefined ? {} : { days }),
    });

    if (request.nextUrl.searchParams.get("format") === "csv") {
      const rows = [
        ["metric", "value"],
        ...Object.entries(analytics.totals),
        ["sign_in_successes", analytics.signIn.successes],
        ["sign_in_failures", analytics.signIn.failures],
        ["mfa_challenges", analytics.signIn.mfaRequired],
        ["sign_up_successes", analytics.signUp.successes],
        ["sign_up_failures", analytics.signUp.failures],
        ...analytics.events.map((event) => [
          `${event.eventType.toLowerCase()}_${event.outcome.toLowerCase()}`,
          event.count,
        ]),
      ];
      const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="knock-analytics.csv"',
          "Cache-Control": "no-store, max-age=0",
          Pragma: "no-cache",
        },
      });
    }

    return NextResponse.json({ analytics }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    const response = errorResponse(error);
    if (response) return response;

    console.error("Authentication analytics request failed.", error);
    return platformJsonError("Unable to load authentication analytics.", 500);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const body = await readPlatformJsonBody(request);
    const parsed = retentionSchema.safeParse(body);
    if (!parsed.success) {
      return platformJsonError("A retention period from 30 to 365 days is required.", 400);
    }

    const { environmentId } = await context.params;
    const updated = await updateAnalyticsRetention({
      userId: user.id,
      environmentId,
      retentionDays: parsed.data.retentionDays,
    });

    return NextResponse.json({ success: true, environment: updated }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    const response = errorResponse(error);
    if (response) return response;

    console.error("Authentication analytics retention update failed.", error);
    return platformJsonError("Unable to update analytics retention.", 500);
  }
}
