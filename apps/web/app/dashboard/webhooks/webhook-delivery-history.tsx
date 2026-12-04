"use client";

import { useCallback, useEffect, useState } from "react";

type Props = {
  environmentId: string;
  endpointId: string;
};

type Delivery = {
  id: string;
  eventType: string;
  status: string;
  attempts: number;
  responseStatus: number | null;
  lastError: string | null;
  lastAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  durationMs: number | null;
  replayOfId: string | null;
};

type Attempt = {
  id: string;
  attemptNumber: number;
  requestBody: string | null;
  requestHeaders: Record<string, string> | null;
  responseBody: string | null;
  responseHeaders: Record<string, string> | null;
  responseStatus: number | null;
  durationMs: number | null;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
};

type DeliveryDetails = Delivery & {
  deliveryAttempts: Attempt[];
  replays: Array<{ id: string; status: string; createdAt: string }>;
  nextAttemptAt: string | null;
};

type Health = {
  health: "HEALTHY" | "DEGRADED" | "UNHEALTHY";
  sampleSize: number;
  delivered: number;
  failed: number;
  failureRate: number;
  consecutiveFailures: number;
  averageLatencyMs: number | null;
  p95LatencyMs: number | null;
  alerts: string[];
};

const button =
  "inline-flex h-8 items-center justify-center rounded-lg border border-zinc-300 px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5";

const statusClass: Record<string, string> = {
  DELIVERED: "text-emerald-700 dark:text-emerald-300",
  FAILED: "text-red-700 dark:text-red-300",
  PENDING: "text-amber-700 dark:text-amber-300",
  PROCESSING: "text-sky-700 dark:text-sky-300",
};

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

async function readJson(response: Response) {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error =
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : "Unable to complete the webhook request.";
    throw new Error(error);
  }
  return body as Record<string, unknown> | null;
}

export default function WebhookDeliveryHistory({
  environmentId,
  endpointId,
}: Props) {
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [selected, setSelected] = useState<DeliveryDetails | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [status, setStatus] = useState("");
  const [eventType, setEventType] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const baseUrl =
    `/api/v1/platform/environments/${encodeURIComponent(environmentId)}` +
    `/webhooks/${encodeURIComponent(endpointId)}`;

  const loadDeliveries = useCallback(async () => {
    setLoading(true);
    setError("");

    const params = new URLSearchParams({
      page: String(page),
      pageSize: "10",
    });
    if (status) params.set("status", status);
    if (eventType.trim()) params.set("eventType", eventType.trim());

    try {
      const response = await fetch(`${baseUrl}/deliveries?${params}`, {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const body = await readJson(response);
      const pagination = body?.pagination as
        | { totalPages?: number }
        | undefined;
      setDeliveries(Array.isArray(body?.deliveries) ? body.deliveries : []);
      const totalPages = pagination?.totalPages;
      setTotalPages(
        typeof totalPages === "number" &&
          Number.isSafeInteger(totalPages) &&
          totalPages > 0
          ? totalPages
          : 1,
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to load webhook deliveries.",
      );
      setDeliveries([]);
    } finally {
      setLoading(false);
    }
  }, [baseUrl, eventType, page, status]);

  const loadHealth = useCallback(async () => {
    try {
      const response = await fetch(`${baseUrl}/health`, {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const body = await readJson(response);
      setHealth(body?.health as Health | null);
    } catch (caught) {
      setHealth(null);
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to load endpoint health.",
      );
    }
  }, [baseUrl]);

  useEffect(() => {
    void loadDeliveries();
  }, [loadDeliveries]);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  async function inspect(deliveryId: string) {
    setError("");
    try {
      const response = await fetch(
        `${baseUrl}/deliveries/${encodeURIComponent(deliveryId)}`,
        { cache: "no-store", headers: { Accept: "application/json" } },
      );
      const body = await readJson(response);
      setSelected(body?.delivery as DeliveryDetails | null);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to inspect this delivery.",
      );
    }
  }

  async function operate(eventId: string, operation: "retry" | "replay") {
    if (
      operation === "replay" &&
      !window.confirm(
        "Replay this event as a new delivery? The receiving service may process it again.",
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `${baseUrl}/deliveries/${encodeURIComponent(eventId)}/${operation}`,
        {
          method: "POST",
          cache: "no-store",
          headers: { Accept: "application/json" },
        },
      );
      await readJson(response);
      await Promise.all([loadDeliveries(), loadHealth()]);
      if (operation === "retry") await inspect(eventId);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : `Unable to ${operation} this delivery.`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-5 space-y-4 rounded-xl border border-zinc-200 p-4 dark:border-white/10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-zinc-950 dark:text-white">
            Delivery history
          </h3>
          <p className="mt-1 text-xs text-zinc-500">
            Request and response inspection is redacted and retained for 30 days.
          </p>
        </div>
        {health && (
          <div className="text-right text-xs">
            <p className={`font-semibold ${statusClass[health.health] ?? ""}`}>
              {health.health}
            </p>
            <p className="mt-1 text-zinc-500">
              {health.delivered} delivered · {health.failed} failed
              {health.p95LatencyMs !== null
                ? ` · p95 ${health.p95LatencyMs} ms`
                : ""}
            </p>
          </div>
        )}
      </div>

      {health?.alerts.map((alert) => (
        <p
          key={alert}
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          {alert}
        </p>
      ))}

      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
          Status
          <select
            value={status}
            onChange={(event) => {
              setPage(1);
              setStatus(event.target.value);
            }}
            className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2 text-sm dark:border-white/10 dark:bg-[#151521]"
          >
            <option value="">All statuses</option>
            <option value="PENDING">Pending</option>
            <option value="PROCESSING">Processing</option>
            <option value="DELIVERED">Delivered</option>
            <option value="FAILED">Dead letter / failed</option>
          </select>
        </label>
        <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
          Event type
          <input
            value={eventType}
            maxLength={120}
            onChange={(event) => {
              setPage(1);
              setEventType(event.target.value);
            }}
            placeholder="user.created"
            className="mt-1 h-9 w-full rounded-lg border border-zinc-300 bg-white px-2 text-sm dark:border-white/10 dark:bg-[#151521]"
          />
        </label>
        <button
          type="button"
          onClick={() => void loadDeliveries()}
          disabled={loading}
          className={`${button} self-end`}
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-200 text-zinc-500 dark:border-white/10">
              <th className="py-2 pr-3 font-medium">Event</th>
              <th className="py-2 pr-3 font-medium">Status</th>
              <th className="py-2 pr-3 font-medium">Attempts</th>
              <th className="py-2 pr-3 font-medium">Latency</th>
              <th className="py-2 pr-3 font-medium">Created</th>
              <th className="py-2 font-medium">Details</th>
            </tr>
          </thead>
          <tbody>
            {deliveries.map((delivery) => (
              <tr
                key={delivery.id}
                className="border-b border-zinc-100 dark:border-white/5"
              >
                <td className="py-2 pr-3 font-mono">{delivery.eventType}</td>
                <td
                  className={`py-2 pr-3 font-semibold ${
                    statusClass[delivery.status] ?? ""
                  }`}
                >
                  {delivery.status}
                </td>
                <td className="py-2 pr-3">{delivery.attempts}</td>
                <td className="py-2 pr-3">
                  {delivery.durationMs === null
                    ? "—"
                    : `${delivery.durationMs} ms`}
                </td>
                <td className="whitespace-nowrap py-2 pr-3">
                  {formatDate(delivery.createdAt)}
                </td>
                <td className="py-2">
                  <button
                    type="button"
                    onClick={() => void inspect(delivery.id)}
                    className={button}
                  >
                    Inspect
                  </button>
                </td>
              </tr>
            ))}
            {!loading && deliveries.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-zinc-500">
                  No deliveries match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-zinc-500">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
              className={button}
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((value) => value + 1)}
              className={button}
            >
              Next
            </button>
          </div>
        </div>
      )}

      {selected && (
        <div className="space-y-3 rounded-lg bg-zinc-50 p-4 dark:bg-white/[0.03]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h4 className="font-medium text-zinc-900 dark:text-white">
                {selected.eventType} · {selected.status}
              </h4>
              <p className="mt-1 break-all font-mono text-[11px] text-zinc-500">
                {selected.id}
                {selected.replayOfId ? ` · replay of ${selected.replayOfId}` : ""}
              </p>
            </div>
            <div className="flex gap-2">
              {selected.status === "FAILED" && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void operate(selected.id, "retry")}
                    className={button}
                  >
                    Retry delivery
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void operate(selected.id, "replay")}
                    className={button}
                  >
                    Replay as new event
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setSelected(null)}
                className={button}
              >
                Close
              </button>
            </div>
          </div>

          {selected.lastError && (
            <p className="text-xs text-red-700 dark:text-red-300">
              {selected.lastError}
            </p>
          )}

          {selected.deliveryAttempts.map((attempt) => (
            <details key={attempt.id} className="rounded border border-zinc-200 p-3 dark:border-white/10">
              <summary className="cursor-pointer text-xs">
                Attempt {attempt.attemptNumber} ·{" "}
                {attempt.responseStatus ?? "No response"} ·{" "}
                {attempt.durationMs ?? "—"} ms · {formatDate(attempt.startedAt)}
              </summary>
              {attempt.error && (
                <p className="mt-2 text-xs text-red-700 dark:text-red-300">
                  {attempt.error}
                </p>
              )}
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <InspectionBlock
                  title="Request headers (sensitive values redacted)"
                  value={JSON.stringify(attempt.requestHeaders ?? {}, null, 2)}
                />
                <InspectionBlock
                  title="Response headers (sensitive values redacted)"
                  value={JSON.stringify(attempt.responseHeaders ?? {}, null, 2)}
                />
                <InspectionBlock
                  title="Request body (redacted)"
                  value={attempt.requestBody ?? "No request body captured."}
                />
                <InspectionBlock
                  title="Response body (redacted)"
                  value={attempt.responseBody ?? "No response body captured."}
                />
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function InspectionBlock({ title, value }: { title: string; value: string }) {
  return (
    <div className="min-w-0">
      <h5 className="mb-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
        {title}
      </h5>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-white p-3 text-[11px] text-zinc-800 dark:bg-black/20 dark:text-zinc-200">
        {value}
      </pre>
    </div>
  );
}
