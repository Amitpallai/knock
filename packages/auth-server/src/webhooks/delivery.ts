import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { IncomingMessage, RequestOptions } from "node:http";
import { prisma } from "database";
import { computeWebhookRetryDelay, isPublicIpAddress, shouldRetryWebhookStatus } from "./delivery-helpers";
import {
  decryptWebhookSecret,
  signWebhookPayload,
  validateWebhookUrl,
} from "./security";

const MAX_ATTEMPTS = 8;
const BATCH_SIZE = 20;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 8 * 1024;
const PROCESSING_LEASE_MS = 2 * 60 * 1000;
const MAX_INSPECTION_BODY_BYTES = 64 * 1024;
const DELIVERY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const RETENTION_PURGE_INTERVAL_MS = 60 * 60 * 1000;
const SENSITIVE_FIELD =
  /password|secret|token|authorization|cookie|credential|api[_-]?key|private|ssn/i;
const SAFE_RESPONSE_HEADERS = new Set([
  "content-type",
  "content-length",
  "date",
  "retry-after",
]);

class PermanentWebhookDeliveryError extends Error {}

let lastRetentionPurgeAt = 0;

type ResolvedAddress = {
  address: string;
  family: number;
};

export type WebhookDeliveryResult = {
  claimed: number;
  delivered: number;
  retried: number;
  failed: number;
  skipped: number;
};

type PinnedResponse = {
  statusCode: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
};

type DeliveryAttemptCapture = {
  status: number | null;
  requestBody: string;
  requestHeaders: Record<string, string>;
  responseBody: string | null;
  responseHeaders: Record<string, string>;
  durationMs: number;
  error: string | null;
  permanent: boolean;
};

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 20) return "[REDACTED:DEPTH_LIMIT]";
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (typeof value !== "object" || value === null) return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_FIELD.test(key)
        ? "[REDACTED]"
        : redactValue(item, depth + 1),
    ]),
  );
}

function redactBody(value: string): string {
  try {
    return JSON.stringify(redactValue(JSON.parse(value)));
  } catch {
    return value
      .replace(
        /((?:password|secret|token|authorization|cookie|credential|api[_-]?key)\s*[:=]\s*["']?)[^,\s"'&}]+/gi,
        "$1[REDACTED]",
      )
      .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]");
  }
}

function limitInspectionBody(value: string): string {
  const buffer = Buffer.from(value, "utf8");
  if (buffer.byteLength <= MAX_INSPECTION_BODY_BYTES) return value;
  return `${buffer.subarray(0, MAX_INSPECTION_BODY_BYTES).toString("utf8")}\n[TRUNCATED]`;
}

function safeResponseHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([name, value]) => SAFE_RESPONSE_HEADERS.has(name.toLowerCase()) && value)
      .map(([name, value]) => [
        name.toLowerCase(),
        Array.isArray(value) ? value.join(", ").slice(0, 1000) : String(value).slice(0, 1000),
      ]),
  );
}

async function resolvePublicAddresses(hostname: string): Promise<ResolvedAddress[]> {
  const normalizedHost = hostname.replace(/^\[|\]$/g, "");

  if (isIP(normalizedHost)) {
    if (!isPublicIpAddress(normalizedHost)) {
      throw new Error("Webhook destination resolves to a non-public address.");
    }

    return [{
      address: normalizedHost,
      family: isIP(normalizedHost),
    }];
  }

  const addresses = await dnsLookup(normalizedHost, {
    all: true,
    verbatim: true,
  });

  if (addresses.length === 0 || addresses.some(
    (entry) => !isPublicIpAddress(entry.address),
  )) {
    throw new Error("Webhook destination resolves to a non-public address.");
  }

  return addresses.map((entry) => ({
    address: entry.address,
    family: entry.family,
  }));
}

function sendPinnedRequest(
  url: URL,
  address: ResolvedAddress,
  body: string,
  headers: Record<string, string>,
): Promise<PinnedResponse> {
  return new Promise((resolve, reject) => {
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const isHttps = url.protocol === "https:";
    const requestOptions: RequestOptions = {
      protocol: url.protocol,
      hostname,
      port: url.port ? Number(url.port) : undefined,
      method: "POST",
      path: `${url.pathname}${url.search}`,
      headers,
      agent: false,
      timeout: REQUEST_TIMEOUT_MS,
      ...(isHttps && isIP(hostname) === 0 ? { servername: hostname } : {}),
      lookup: ((
        _requestedHostname: string,
        _options: unknown,
        callback: (
          error: NodeJS.ErrnoException | null,
          addressValue: string,
          family: number,
        ) => void,
      ) => callback(null, address.address, address.family)) as never,
    };

    const makeRequest = isHttps ? httpsRequest : httpRequest;
    const request = makeRequest(requestOptions, (response: IncomingMessage) => {
      let received = 0;
      const chunks: Buffer[] = [];

      response.on("data", (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        received += buffer.byteLength;

        if (received > MAX_RESPONSE_BYTES) {
          request.destroy(new Error("Webhook response exceeded the size limit."));
          return;
        }
        chunks.push(buffer);
      });

      response.on("end", () => {
        resolve({
          statusCode: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
          headers: response.headers,
        });
      });

      response.on("error", reject);
    });

    request.on("timeout", () => {
      request.destroy(new Error("Webhook request timed out."));
    });

    request.on("error", reject);
    request.end(body);
  });
}

async function deliver(
  event: {
    id: string;
    eventType: string;
    payload: unknown;
    createdAt: Date;
    attempts: number;
    endpoint: {
      url: string;
      secretEncrypted: string | null;
      enabled: boolean;
    };
  },
): Promise<DeliveryAttemptCapture> {
  const startedAt = Date.now();
  const envelope = {
    id: event.id,
    type: event.eventType,
    created_at: event.createdAt.toISOString(),
    data: event.payload,
  };
  const requestBody = limitInspectionBody(
    redactBody(JSON.stringify(envelope)),
  );
  let requestHeaders: Record<string, string> = {};

  try {
    if (!event.endpoint.enabled || !event.endpoint.secretEncrypted) {
      throw new PermanentWebhookDeliveryError(
        "Webhook endpoint is disabled or has no encrypted secret.",
      );
    }

    const normalizedUrl = validateWebhookUrl(event.endpoint.url);
    const url = new URL(normalizedUrl);
    const addresses = await resolvePublicAddresses(url.hostname);
    const secret = decryptWebhookSecret(event.endpoint.secretEncrypted);
    const timestamp = Math.floor(Date.now() / 1000);
    const rawBody = JSON.stringify(envelope);
    const signature = signWebhookPayload(secret, timestamp, rawBody);

    const headers = {
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(rawBody, "utf8")),
      "User-Agent": "Knock-Webhooks/1.0",
      "X-Knock-Event-Id": event.id,
      "X-Knock-Event": event.eventType,
      "X-Knock-Timestamp": String(timestamp),
      "X-Knock-Signature": signature,
    };

    requestHeaders = {
      "content-type": headers["Content-Type"],
      "user-agent": headers["User-Agent"],
      "x-knock-event-id": headers["X-Knock-Event-Id"],
      "x-knock-event": headers["X-Knock-Event"],
      "x-knock-timestamp": headers["X-Knock-Timestamp"],
      "x-knock-signature": "[REDACTED]",
    };

    const response = await sendPinnedRequest(
      url,
      addresses[0]!,
      rawBody,
      headers,
    );

    return {
      status: response.statusCode,
      requestBody,
      requestHeaders,
      responseBody: limitInspectionBody(redactBody(response.body)),
      responseHeaders: safeResponseHeaders(response.headers),
      durationMs: Date.now() - startedAt,
      error: null,
      permanent: false,
    };
  } catch (error) {
    return {
      status: null,
      requestBody,
      requestHeaders,
      responseBody: null,
      responseHeaders: {},
      durationMs: Date.now() - startedAt,
      error: safeErrorMessage(error),
      permanent: error instanceof PermanentWebhookDeliveryError,
    };
  }
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Webhook delivery failed.";
  return message.replace(/[\r\n]+/g, " ").slice(0, 1000);
}

async function claimDueEvents(now: Date) {
  const staleBefore = new Date(now.getTime() - PROCESSING_LEASE_MS);

  const candidates = await prisma.webhookEvent.findMany({
    where: {
      OR: [
        {
          status: "PENDING",
          OR: [
            { nextAttemptAt: null },
            { nextAttemptAt: { lte: now } },
          ],
        },
        {
          status: "PROCESSING",
          processingStartedAt: { lt: staleBefore },
        },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: BATCH_SIZE,
    select: {
      id: true,
      status: true,
      processingStartedAt: true,
    },
  });

  const claimedIds: string[] = [];

  for (const candidate of candidates) {
    const where = candidate.status === "PENDING"
      ? {
          id: candidate.id,
          status: "PENDING" as const,
          OR: [
            { nextAttemptAt: null },
            { nextAttemptAt: { lte: now } },
          ],
        }
      : {
          id: candidate.id,
          status: "PROCESSING" as const,
          processingStartedAt: candidate.processingStartedAt,
        };

    const updated = await prisma.webhookEvent.updateMany({
      where,
      data: {
        status: "PROCESSING",
        processingStartedAt: now,
        lastAttemptAt: now,
        nextAttemptAt: null,
        attempts: { increment: 1 },
      },
    });

    if (updated.count === 1) claimedIds.push(candidate.id);
  }

  return claimedIds;
}

/**
 * Processes one bounded batch. Schedule this function from a trusted
 * background worker, not from a public HTTP route.
 */
export async function processWebhookDeliveries(): Promise<WebhookDeliveryResult> {
  const now = new Date();
  if (now.getTime() - lastRetentionPurgeAt >= RETENTION_PURGE_INTERVAL_MS) {
    await prisma.webhookEvent.deleteMany({
      where: {
        createdAt: { lt: new Date(now.getTime() - DELIVERY_RETENTION_MS) },
      },
    });
    lastRetentionPurgeAt = now.getTime();
  }

  const claimedIds = await claimDueEvents(now);

  const result: WebhookDeliveryResult = {
    claimed: claimedIds.length,
    delivered: 0,
    retried: 0,
    failed: 0,
    skipped: 0,
  };

  for (const id of claimedIds) {
    const event = await prisma.webhookEvent.findUnique({
      where: { id },
      select: {
        id: true,
        eventType: true,
        payload: true,
        createdAt: true,
        attempts: true,
        lastAttemptAt: true,
        endpoint: {
          select: {
            url: true,
            secretEncrypted: true,
            enabled: true,
          },
        },
      },
    });

    if (!event) {
      result.skipped += 1;
      continue;
    }

    const attempt = await deliver(event);
    const completedAt = new Date();
    const httpError =
      attempt.status !== null &&
      (attempt.status < 200 || attempt.status >= 300)
        ? `Webhook endpoint returned HTTP ${attempt.status}.`
        : null;
    const errorMessage = attempt.error ?? httpError;

    const previousAttempts = await prisma.webhookDeliveryAttempt.aggregate({
      where: { eventId: event.id },
      _max: { attemptNumber: true },
    });

    await prisma.webhookDeliveryAttempt.create({
      data: {
        eventId: event.id,
        attemptNumber: (previousAttempts._max.attemptNumber ?? 0) + 1,
        requestBody: attempt.requestBody,
        requestHeaders: attempt.requestHeaders,
        responseBody: attempt.responseBody,
        responseHeaders: attempt.responseHeaders,
        responseStatus: attempt.status,
        durationMs: attempt.durationMs,
        error: errorMessage,
        startedAt: event.lastAttemptAt ?? new Date(
          completedAt.getTime() - attempt.durationMs,
        ),
        completedAt,
      },
    });

    if (
      attempt.status !== null &&
      attempt.status >= 200 &&
      attempt.status < 300
    ) {
      await prisma.webhookEvent.updateMany({
        where: { id, status: "PROCESSING" },
        data: {
          status: "DELIVERED",
          deliveredAt: completedAt,
          responseStatus: attempt.status,
          processingStartedAt: null,
          lastError: null,
        },
      });
      result.delivered += 1;
      continue;
    }

    const exhausted = event.attempts >= MAX_ATTEMPTS;
    const retryable = !attempt.permanent &&
      (attempt.status === null || shouldRetryWebhookStatus(attempt.status));

    if (retryable && !exhausted) {
      await prisma.webhookEvent.updateMany({
        where: { id, status: "PROCESSING" },
        data: {
          status: "PENDING",
          responseStatus: attempt.status,
          nextAttemptAt: new Date(
            Date.now() + computeWebhookRetryDelay(event.attempts),
          ),
          processingStartedAt: null,
          lastError: errorMessage,
        },
      });
      result.retried += 1;
    } else {
      await prisma.webhookEvent.updateMany({
        where: { id, status: "PROCESSING" },
        data: {
          status: "FAILED",
          responseStatus: attempt.status,
          processingStartedAt: null,
          nextAttemptAt: null,
          lastError: errorMessage,
        },
      });
      result.failed += 1;
    }
  }

  return result;
}
