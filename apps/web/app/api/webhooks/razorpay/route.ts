import { NextRequest, NextResponse } from "next/server";
import {
  receiveRazorpayBillingWebhook,
  dispatchRazorpayBillingWebhook,
  RazorpayWebhookError,
} from "@knock/auth-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1024 * 1024;

class RequestBodyError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "RequestBodyError";
  }
}

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
    },
  });
}

async function readBoundedRawBody(
  request: NextRequest,
): Promise<string> {
  const contentLength = request.headers.get("content-length");

  if (
    contentLength &&
    (!/^\d+$/.test(contentLength) ||
      Number(contentLength) > MAX_BODY_BYTES)
  ) {
    throw new RequestBodyError("Request body is too large.", 413);
  }

  if (!request.body) {
    throw new RequestBodyError("Request body is required.", 400);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RequestBodyError("Request body is too large.", 413);
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new RequestBodyError("Request body is not valid UTF-8.", 400);
  }
}

export async function POST(request: NextRequest) {
  if (
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .includes("application/json")
  ) {
    return jsonResponse(
      { error: "Content-Type must be application/json." },
      415,
    );
  }

  const signature = request.headers.get("x-razorpay-signature");
  const eventId = request.headers.get("x-razorpay-event-id");

  if (!signature || !eventId) {
    return jsonResponse(
      { error: "Required Razorpay webhook headers are missing." },
      400,
    );
  }

  try {
    const rawBody = await readBoundedRawBody(request);

    const intake = await receiveRazorpayBillingWebhook({
      rawBody,
      signature,
      eventId,
    });

    const dispatch = await dispatchRazorpayBillingWebhook({
      eventRecordId: intake.eventRecordId,
    });

    if (dispatch.deferred) {
      return jsonResponse(
        {
          accepted: true,
          deferred: true,
          eventType: dispatch.eventType,
          message: "Webhook stored; no processor is registered yet.",
        },
        200,
      );
    }

    return jsonResponse({
      accepted: true,
      duplicate: intake.duplicate || dispatch.duplicate,
      processed: dispatch.processed,
      eventType: intake.eventType,
    });
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return jsonResponse({ error: error.message }, error.status);
    }

    if (error instanceof RazorpayWebhookError) {
      const status =
        error.code === "INVALID_SIGNATURE" ? 401 : 400;

      return jsonResponse({ error: error.message }, status);
    }

    // Do not acknowledge failed processing: Razorpay can retry delivery.
    console.error("[Knock Razorpay webhook] Processing failed.");

    return jsonResponse(
      { error: "Webhook processing is temporarily unavailable." },
      503,
    );
  }
}
