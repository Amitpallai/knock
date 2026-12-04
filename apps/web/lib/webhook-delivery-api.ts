import { WebhookDeliveryOperationsError } from "@knock/auth-server";
import { platformJsonError } from "@/lib/platform-api";

export function webhookDeliveryErrorResponse(error: unknown) {
  if (error instanceof WebhookDeliveryOperationsError) {
    const status =
      error.code === "NOT_FOUND"
        ? 404
        : error.code === "FORBIDDEN"
          ? 403
          : error.code === "INVALID_STATE"
            ? 409
            : 400;

    return platformJsonError(error.message, status);
  }

  console.error("Webhook delivery operation failed.");
  return platformJsonError("Unable to process the webhook delivery request.", 500);
}
