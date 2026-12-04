import { prisma, Prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type DeliveryStatus = "PENDING" | "PROCESSING" | "DELIVERED" | "FAILED";

export class WebhookDeliveryOperationsError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "INVALID_STATE",
  ) {
    super(message);
    this.name = "WebhookDeliveryOperationsError";
  }
}

function requiredId(value: string, label: string): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > 200
  ) {
    throw new WebhookDeliveryOperationsError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }
  return value.trim();
}

async function requireEndpointAccess(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
}) {
  const environment = await prisma.environment.findFirst({
    where: {
      id: input.environmentId,
      application: {
        workspace: { members: { some: { userId: input.userId } } },
      },
    },
    select: {
      id: true,
      application: {
        select: {
          workspace: {
            select: {
              members: {
                where: { userId: input.userId },
                select: { role: true },
                take: 1,
              },
            },
          },
        },
      },
    },
  });

  if (!environment) {
    throw new WebhookDeliveryOperationsError(
      "Environment not found or access denied.",
      "NOT_FOUND",
    );
  }

  const role = environment.application.workspace.members[0]?.role;
  if (!role || !hasWorkspacePermission(role, "webhooks.manage")) {
    throw new WebhookDeliveryOperationsError(
      "Your workspace role cannot inspect or operate webhook deliveries.",
      "FORBIDDEN",
    );
  }

  const endpoint = await prisma.webhookEndpoint.findFirst({
    where: { id: input.endpointId, environmentId: input.environmentId },
    select: { id: true, environmentId: true, url: true, enabled: true },
  });

  if (!endpoint) {
    throw new WebhookDeliveryOperationsError(
      "Webhook endpoint not found.",
      "NOT_FOUND",
    );
  }

  return endpoint;
}

function validateFilter(input: {
  eventType?: string;
  status?: string;
  from?: Date;
  to?: Date;
}) {
  if (
    input.status !== undefined &&
    !["PENDING", "PROCESSING", "DELIVERED", "FAILED"].includes(input.status)
  ) {
    throw new WebhookDeliveryOperationsError(
      "Invalid webhook delivery status.",
      "INVALID_INPUT",
    );
  }

  if (
    input.eventType !== undefined &&
    (!input.eventType.trim() ||
      input.eventType.length > 120 ||
      !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(input.eventType))
  ) {
    throw new WebhookDeliveryOperationsError(
      "Invalid webhook event type.",
      "INVALID_INPUT",
    );
  }

  if (
    (input.from && Number.isNaN(input.from.getTime())) ||
    (input.to && Number.isNaN(input.to.getTime())) ||
    (input.from && input.to && input.from > input.to)
  ) {
    throw new WebhookDeliveryOperationsError(
      "Invalid webhook delivery date range.",
      "INVALID_INPUT",
    );
  }
}

function deliveryWhere(input: {
  endpointId: string;
  status?: DeliveryStatus;
  eventType?: string;
  from?: Date;
  to?: Date;
}) {
  return {
    endpointId: input.endpointId,
    ...(input.status ? { status: input.status } : {}),
    ...(input.eventType ? { eventType: input.eventType } : {}),
    ...(input.from || input.to
      ? {
          createdAt: {
            ...(input.from ? { gte: input.from } : {}),
            ...(input.to ? { lte: input.to } : {}),
          },
        }
      : {}),
  };
}

export async function listWebhookDeliveries(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
  page?: number;
  pageSize?: number;
  status?: string;
  eventType?: string;
  from?: Date;
  to?: Date;
}) {
  const userId = requiredId(input.userId, "user ID");
  const environmentId = requiredId(input.environmentId, "environment ID");
  const endpointId = requiredId(input.endpointId, "endpoint ID");
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 25;

  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw new WebhookDeliveryOperationsError(
      "Invalid webhook delivery pagination.",
      "INVALID_INPUT",
    );
  }

  validateFilter(input);
  const endpoint = await requireEndpointAccess({
    userId,
    environmentId,
    endpointId,
  });
  const where = deliveryWhere({
    endpointId,
    status: input.status as DeliveryStatus | undefined,
    eventType: input.eventType,
    from: input.from,
    to: input.to,
  });

  const [events, total] = await Promise.all([
    prisma.webhookEvent.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        eventType: true,
        status: true,
        attempts: true,
        responseStatus: true,
        lastError: true,
        lastAttemptAt: true,
        deliveredAt: true,
        createdAt: true,
        replayOfId: true,
        deliveryAttempts: {
          orderBy: { startedAt: "desc" },
          take: 1,
          select: { durationMs: true },
        },
      },
    }),
    prisma.webhookEvent.count({ where }),
  ]);

  return {
    endpoint,
    deliveries: events.map(({ deliveryAttempts, ...event }) => ({
      ...event,
      durationMs: deliveryAttempts[0]?.durationMs ?? null,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
      hasNextPage: page * pageSize < total,
      hasPreviousPage: page > 1,
    },
  };
}

export async function getWebhookDeliveryDetails(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
  eventId: string;
}) {
  const userId = requiredId(input.userId, "user ID");
  const environmentId = requiredId(input.environmentId, "environment ID");
  const endpointId = requiredId(input.endpointId, "endpoint ID");
  const eventId = requiredId(input.eventId, "event ID");
  const endpoint = await requireEndpointAccess({
    userId,
    environmentId,
    endpointId,
  });

  const delivery = await prisma.webhookEvent.findFirst({
    where: { id: eventId, endpointId },
    select: {
      id: true,
      endpointId: true,
      replayOfId: true,
      eventType: true,
      status: true,
      attempts: true,
      responseStatus: true,
      lastError: true,
      nextAttemptAt: true,
      lastAttemptAt: true,
      deliveredAt: true,
      createdAt: true,
      deliveryAttempts: {
        orderBy: { startedAt: "asc" },
        select: {
          id: true,
          attemptNumber: true,
          requestBody: true,
          requestHeaders: true,
          responseBody: true,
          responseHeaders: true,
          responseStatus: true,
          durationMs: true,
          error: true,
          startedAt: true,
          completedAt: true,
        },
      },
      replays: {
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, status: true, createdAt: true },
      },
    },
  });

  if (!delivery) {
    throw new WebhookDeliveryOperationsError(
      "Webhook delivery not found.",
      "NOT_FOUND",
    );
  }

  return { endpoint, delivery };
}

async function writeWebhookAudit(input: {
  tx: Transaction;
  environmentId: string;
  userId: string;
  endpointId: string;
  eventId: string;
  action: string;
}) {
  await input.tx.auditLog.create({
    data: {
      environmentId: input.environmentId,
      actorPlatformUserId: input.userId,
      action: input.action,
      resourceType: "webhook_event",
      resourceId: input.eventId,
      metadata: { endpointId: input.endpointId },
    },
  });
}

export async function retryFailedWebhookDelivery(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
  eventId: string;
}) {
  const userId = requiredId(input.userId, "user ID");
  const environmentId = requiredId(input.environmentId, "environment ID");
  const endpointId = requiredId(input.endpointId, "endpoint ID");
  const eventId = requiredId(input.eventId, "event ID");
  await requireEndpointAccess({ userId, environmentId, endpointId });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.webhookEvent.updateMany({
      where: { id: eventId, endpointId, status: "FAILED" },
      data: {
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: new Date(),
        processingStartedAt: null,
        lastError: null,
        responseStatus: null,
        deliveredAt: null,
      },
    });

    if (updated.count !== 1) {
      throw new WebhookDeliveryOperationsError(
        "Only a failed delivery can be retried.",
        "INVALID_STATE",
      );
    }

    await writeWebhookAudit({
      tx,
      environmentId,
      userId,
      endpointId,
      eventId,
      action: "webhook.delivery.retried",
    });

    return { id: eventId, queued: true };
  });
}

export async function replayWebhookDelivery(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
  eventId: string;
}) {
  const userId = requiredId(input.userId, "user ID");
  const environmentId = requiredId(input.environmentId, "environment ID");
  const endpointId = requiredId(input.endpointId, "endpoint ID");
  const eventId = requiredId(input.eventId, "event ID");
  await requireEndpointAccess({ userId, environmentId, endpointId });

  const source = await prisma.webhookEvent.findFirst({
    where: { id: eventId, endpointId },
    select: { id: true, eventType: true, payload: true, status: true },
  });

  if (!source) {
    throw new WebhookDeliveryOperationsError(
      "Webhook delivery not found.",
      "NOT_FOUND",
    );
  }
  if (source.status !== "FAILED") {
    throw new WebhookDeliveryOperationsError(
      "Only a failed delivery can be replayed.",
      "INVALID_STATE",
    );
  }

  return prisma.$transaction(async (tx) => {
    const replay = await tx.webhookEvent.create({
      data: {
        endpointId,
        replayOfId: source.id,
        eventType: source.eventType,
        payload:
          source.payload === null
            ? Prisma.JsonNull
            : (source.payload as Prisma.InputJsonValue),
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: new Date(),
      },
      select: { id: true, status: true, createdAt: true, replayOfId: true },
    });

    await writeWebhookAudit({
      tx,
      environmentId,
      userId,
      endpointId,
      eventId: replay.id,
      action: "webhook.delivery.replayed",
    });

    return replay;
  });
}

export async function getWebhookEndpointHealth(input: {
  userId: string;
  environmentId: string;
  endpointId: string;
}) {
  const userId = requiredId(input.userId, "user ID");
  const environmentId = requiredId(input.environmentId, "environment ID");
  const endpointId = requiredId(input.endpointId, "endpoint ID");
  const endpoint = await requireEndpointAccess({
    userId,
    environmentId,
    endpointId,
  });

  const events = await prisma.webhookEvent.findMany({
    where: { endpointId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      status: true,
      deliveryAttempts: {
        orderBy: { startedAt: "desc" },
        take: 1,
        select: { durationMs: true },
      },
    },
  });

  const failures = events.filter((event) => event.status === "FAILED").length;
  const delivered = events.filter((event) => event.status === "DELIVERED").length;
  const latencies = events
    .filter((event) => event.status === "DELIVERED")
    .map((event) => event.deliveryAttempts[0]?.durationMs)
    .filter((value): value is number => value !== undefined)
    .sort((left, right) => left - right);

  let consecutiveFailures = 0;
  for (const event of events) {
    if (event.status === "FAILED") consecutiveFailures += 1;
    else break;
  }

  const failureRate = events.length === 0 ? 0 : failures / events.length;
  const p95Index = Math.max(0, Math.ceil(latencies.length * 0.95) - 1);
  const p95LatencyMs =
    latencies.length > 0 ? (latencies[p95Index] ?? null) : null;
  const alerts: string[] = [];

  if (consecutiveFailures >= 3) {
    alerts.push(`${consecutiveFailures} consecutive deliveries failed.`);
  }
  if (events.length >= 5 && failureRate > 0.2) {
    alerts.push("More than 20% of recent deliveries failed.");
  }
  if (p95LatencyMs !== null && p95LatencyMs > 5000) {
    alerts.push("The 95th percentile delivery latency exceeds 5 seconds.");
  }

  return {
    endpoint,
    health:
      consecutiveFailures >= 3 || (events.length >= 5 && failureRate > 0.5)
        ? "UNHEALTHY"
        : alerts.length > 0
          ? "DEGRADED"
          : "HEALTHY",
    sampleSize: events.length,
    delivered,
    failed: failures,
    failureRate,
    consecutiveFailures,
    averageLatencyMs:
      latencies.length > 0
        ? Math.round(
            latencies.reduce((sum, latency) => sum + latency, 0) /
              latencies.length,
          )
        : null,
    p95LatencyMs,
    alerts,
  };
}
