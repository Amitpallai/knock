import { NextRequest, NextResponse } from "next/server";
import { getWebhookDeliveryDetails } from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import { platformJsonError } from "@/lib/platform-api";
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

export async function GET(_request: NextRequest, context: Context) {
  try {
    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId, endpointId, eventId } = await context.params;
    const result = await getWebhookDeliveryDetails({
      userId: user.id,
      environmentId,
      endpointId,
      eventId,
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
