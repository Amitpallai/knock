
import { prisma } from "database";
import type { Prisma } from "database";
import {
  getRazorpayWebhookSecret,
  verifyRazorpayWebhookSignature,
} from "./razorpay-security";

type WebhookDatabase = Pick<typeof prisma, "billingWebhookEvent">;

export type RazorpayWebhookEnvelope = {
  entity: "event";
  event: string;
  payload: Record<string, unknown>;
  created_at?: number;
};

export class RazorpayWebhookError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "INVALID_SIGNATURE"
      | "INVALID_PAYLOAD",
  ) {
    super(message);
    this.name = "RazorpayWebhookError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    isRecord(error) &&
    error.code === "P2002"
  );
}

export async function receiveRazorpayBillingWebhook(
  input: {
    rawBody: string;
    signature: string;
    eventId: string;
  },
  dependencies: {
    db?: WebhookDatabase;
    getSecret?: () => string;
  } = {},
) {
  const rawBody = input.rawBody;
  const signature = input.signature?.trim();
  const eventId = input.eventId?.trim();

  if (
    typeof rawBody !== "string" ||
    !rawBody ||
    Buffer.byteLength(rawBody, "utf8") > 1024 * 1024 ||
    !signature ||
    !eventId ||
    eventId.length > 255
  ) {
    throw new RazorpayWebhookError(
      "Invalid Razorpay webhook request.",
      "INVALID_INPUT",
    );
  }

  const secret = (
    dependencies.getSecret ?? getRazorpayWebhookSecret
  )();

  if (
    !verifyRazorpayWebhookSignature({
      rawBody,
      signature,
      secret,
    })
  ) {
    throw new RazorpayWebhookError(
      "Razorpay webhook signature verification failed.",
      "INVALID_SIGNATURE",
    );
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new RazorpayWebhookError(
      "Razorpay webhook payload is not valid JSON.",
      "INVALID_PAYLOAD",
    );
  }
  if (
    !isRecord(parsed) ||
    parsed.entity !== "event" ||
    typeof parsed.event !== "string" ||
    !parsed.event.trim() ||
    parsed.event.length > 128 ||
    !isRecord(parsed.payload)
  ) {
    throw new RazorpayWebhookError(
      "Razorpay webhook payload has an invalid structure.",
      "INVALID_PAYLOAD",
    );
  }

  const db = dependencies.db ?? prisma;

  try {
    const stored = await db.billingWebhookEvent.create({
      data: {
        razorpayEventId: eventId,
        eventType: parsed.event,
        payload: parsed as Prisma.InputJsonValue,
      },
      select: {
        id: true,
        processedAt: true,
      },
    });

    return {
      accepted: true as const,
      duplicate: false as const,
      processable: true as const,
      eventType: parsed.event,
      eventRecordId: stored.id,
    };
  } catch (error) {
    if (!isUniqueConstraintViolation(error)) {
      throw error;
    }

    const existing = await db.billingWebhookEvent.findUnique({
      where: {
        razorpayEventId: eventId,
      },
      select: {
        id: true,
        eventType: true,
        processedAt: true,
      },
    });

    if (!existing) {
      throw error;
    }

    return {
      accepted: true as const,
      duplicate: true as const,
      processable: existing.processedAt === null,
      eventType: existing.eventType,
      eventRecordId: existing.id,
    };
  }
}
