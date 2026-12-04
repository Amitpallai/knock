import { prisma } from "database";

const MAX_PAYLOAD_BYTES = 256 * 1024;
const MAX_EVENT_TYPE_LENGTH = 120;

export class WebhookQueueError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "PAYLOAD_TOO_LARGE",
  ) {
    super(message);
    this.name = "WebhookQueueError";
  }
}

export type EnqueueWebhookEventInput = {
  environmentId: string;
  eventType: string;
  payload: unknown;
};

export type EnqueueWebhookEventResult = {
  queued: number;
};

function normalizeRequiredString(
  value: string,
  label: string,
  maxLength: number,
): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maxLength
  ) {
    throw new WebhookQueueError(`A valid ${label} is required.`, "INVALID_INPUT");
  }

  return value.trim();
}

function serializePayload(payload: unknown): string {
  let serialized: string | undefined;

  try {
    serialized = JSON.stringify(payload);
  } catch {
    throw new WebhookQueueError(
      "Webhook payload must be valid JSON.",
      "INVALID_INPUT",
    );
  }

  if (
    !serialized ||
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    throw new WebhookQueueError(
      "Webhook payload must be a JSON object.",
      "INVALID_INPUT",
    );
  }

  if (Buffer.byteLength(serialized, "utf8") > MAX_PAYLOAD_BYTES) {
    throw new WebhookQueueError(
      "Webhook payload exceeds the 256 KB limit.",
      "PAYLOAD_TOO_LARGE",
    );
  }

  try {
    const normalized: unknown = JSON.parse(serialized);

    if (
      typeof normalized !== "object" ||
      normalized === null ||
      Array.isArray(normalized)
    ) {
      throw new Error("Payload is not an object.");
    }
  } catch {
    throw new WebhookQueueError(
      "Webhook payload must be valid JSON.",
      "INVALID_INPUT",
    );
  }

  return serialized;
}

/**
 * Creates one pending delivery per enabled endpoint in an environment.
 * Endpoints without an encrypted secret are intentionally excluded.
 */
export async function enqueueWebhookEvent(
  input: EnqueueWebhookEventInput,
): Promise<EnqueueWebhookEventResult> {
  if (!input || typeof input !== "object") {
    throw new WebhookQueueError("A valid event is required.", "INVALID_INPUT");
  }

  const environmentId = normalizeRequiredString(
    input.environmentId,
    "environment ID",
    200,
  );

  const eventType = normalizeRequiredString(
    input.eventType,
    "event type",
    MAX_EVENT_TYPE_LENGTH,
  );

  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(eventType)) {
    throw new WebhookQueueError(
      "Event type must use lowercase letters, numbers, dots, underscores, or hyphens.",
      "INVALID_INPUT",
    );
  }

  const serializedPayload = serializePayload(input.payload);
  const payload = JSON.parse(serializedPayload) as never;

  const endpoints = await prisma.webhookEndpoint.findMany({
    where: {
      environmentId,
      enabled: true,
      secretEncrypted: { not: null },
    },
    select: { id: true },
  });

  if (endpoints.length === 0) {
    return { queued: 0 };
  }

  const result = await prisma.webhookEvent.createMany({
    data: endpoints.map((endpoint) => ({
      endpointId: endpoint.id,
      eventType,
      payload,
      status: "PENDING" as const,
      attempts: 0,
      nextAttemptAt: new Date(),
    })),
  });

  return { queued: result.count };
}
