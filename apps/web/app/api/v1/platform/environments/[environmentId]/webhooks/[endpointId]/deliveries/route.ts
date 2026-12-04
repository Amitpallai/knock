import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listWebhookDeliveries } from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import { platformJsonError } from "@/lib/platform-api";
import { webhookDeliveryErrorResponse } from "@/lib/webhook-delivery-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ environmentId: string; endpointId: string }>;
};

const querySchema = z.object({
  page: z.string().regex(/^[1-9]\d*$/).optional(),
  pageSize: z.string().regex(/^[1-9]\d*$/).optional(),
  status: z.enum(["PENDING", "PROCESSING", "DELIVERED", "FAILED"]).optional(),
  eventType: z.string().trim().min(1).max(120).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
}).strict();

export async function GET(request: NextRequest, context: Context) {
  try {
    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const query = querySchema.safeParse(
      Object.fromEntries(request.nextUrl.searchParams.entries()),
    );
    if (!query.success) {
      return platformJsonError("Invalid webhook delivery query.", 400);
    }

    const { environmentId, endpointId } = await context.params;
    const result = await listWebhookDeliveries({
      userId: user.id,
      environmentId,
      endpointId,
      page: query.data.page ? Number(query.data.page) : undefined,
      pageSize: query.data.pageSize ? Number(query.data.pageSize) : undefined,
      status: query.data.status,
      eventType: query.data.eventType,
      from: query.data.from ? new Date(query.data.from) : undefined,
      to: query.data.to ? new Date(query.data.to) : undefined,
    });

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    return webhookDeliveryErrorResponse(error);
  }
}
