import { NextRequest, NextResponse } from "next/server";
import { replayWebhookDelivery } from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import { hasValidPlatformOrigin, platformJsonError } from "@/lib/platform-api";
import { webhookDeliveryErrorResponse } from "@/lib/webhook-delivery-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{
    environmentId: string;
    endpointId: string;
    eventId: string;
  }>;
};

export async function POST(request: NextRequest, context: Context) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return platformJsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId, endpointId, eventId } = await context.params;
    const result = await replayWebhookDelivery({
      userId: user.id,
      environmentId,
      endpointId,
      eventId,
    });

    return NextResponse.json({ success: true, delivery: result }, {
      status: 201,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    return webhookDeliveryErrorResponse(error);
  }
}
