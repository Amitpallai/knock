import { NextRequest, NextResponse } from "next/server";
import { getWebhookEndpointHealth } from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import { platformJsonError } from "@/lib/platform-api";
import { webhookDeliveryErrorResponse } from "@/lib/webhook-delivery-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ environmentId: string; endpointId: string }>;
};

export async function GET(_request: NextRequest, context: Context) {
  try {
    const user = await getPlatformUser();
    if (!user) return platformJsonError("Authentication required.", 401);

    const { environmentId, endpointId } = await context.params;
    const health = await getWebhookEndpointHealth({
      userId: user.id,
      environmentId,
      endpointId,
    });

    return NextResponse.json({ health }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (error) {
    return webhookDeliveryErrorResponse(error);
  }
}
