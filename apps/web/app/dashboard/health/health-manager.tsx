"use client";

import { useCallback, useEffect, useState } from "react";

type Health = {
  status: "healthy" | "degraded";
  checkedAt: string;
  services: {
    database: "healthy" | "unavailable";
    cache: "healthy" | "unavailable";
  };
  webhookWorker: { running: boolean; leaseExpiresInMs: number | null };
  retention: {
    expiredWebhookEvents: number;
    overdueWorkspaceDeletions: number;
  };
  applicationActivity: Array<{
    id: string;
    name: string;
    applicationName: string;
    workspaceName: string;
    total: number;
    failures: number;
  }>;
};

const card =
  "rounded-xl border border-zinc-200 bg-white p-5 dark:border-white/10 dark:bg-white/[0.03]";

export default function HealthManager() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/v1/platform/system-health", {
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok && response.status !== 503) {
        throw new Error(body.error || "Unable to load platform health.");
      }
      setHealth(body);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to load platform health.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Core services</h2>
          {health ? (
            <p className="mt-1 text-xs text-zinc-500">
              Checked {new Date(health.checkedAt).toLocaleString()}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          className="rounded-lg border border-zinc-300 px-4 py-2 text-sm dark:border-white/10"
          onClick={() => void load()}
          disabled={loading}
        >
          {loading ? "Checking…" : "Run checks"}
        </button>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
      {health ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {Object.entries(health.services).map(([name, status]) => (
              <article className={card} key={name}>
                <p className="text-sm text-zinc-500">
                  {name === "cache" ? "Redis cache" : "Database"}
                </p>
                <p
                  className={`mt-2 text-xl font-semibold ${status === "healthy" ? "text-emerald-600" : "text-red-600"}`}
                >
                  {status === "healthy" ? "Operational" : "Unavailable"}
                </p>
              </article>
            ))}
          </div>
          <article className={card}>
            <p className="text-sm text-zinc-500">Webhook delivery worker</p>
            <p
              className={`mt-2 text-xl font-semibold ${health.webhookWorker.running ? "text-emerald-600" : "text-amber-600"}`}
            >
              {health.webhookWorker.running ? "Running" : "Not detected"}
            </p>
            {health.webhookWorker.leaseExpiresInMs !== null ? (
              <p className="mt-1 text-xs text-zinc-500">
                Lease renews in{" "}
                {Math.ceil(health.webhookWorker.leaseExpiresInMs / 1000)}{" "}
                seconds
              </p>
            ) : null}
          </article>
          <div>
            <h2 className="mb-3 text-lg font-semibold">
              Retention verification
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <article className={card}>
                <p className="text-sm text-zinc-500">
                  Expired webhook events pending purge
                </p>
                <p className="mt-2 text-xl font-semibold">
                  {health.retention.expiredWebhookEvents}
                </p>
              </article>
              <article className={card}>
                <p className="text-sm text-zinc-500">
                  Workspace deletions past due
                </p>
                <p className="mt-2 text-xl font-semibold">
                  {health.retention.overdueWorkspaceDeletions}
                </p>
              </article>
            </div>
            <p className="mt-2 text-xs text-zinc-500">
              Webhook retention is checked against the configured 30-day window.
              Scheduled workspace deletion requires the retention job to be
              configured and running.
            </p>
          </div>
          <div>
            <h2 className="mb-3 text-lg font-semibold">
              Authentication activity · last 24 hours
            </h2>
            {health.applicationActivity.length === 0 ? (
              <p className={`${card} text-sm text-zinc-500`}>
                No application environments are available.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/10">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="bg-zinc-50 text-xs uppercase text-zinc-500 dark:bg-white/5">
                    <tr>
                      <th className="px-4 py-3">Environment</th>
                      <th className="px-4 py-3">Authentication events</th>
                      <th className="px-4 py-3">Non-success outcomes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-white/10">
                    {health.applicationActivity.map((item) => (
                      <tr key={item.id}>
                        <td className="px-4 py-3">
                          <span className="font-medium">
                            {item.workspaceName} / {item.applicationName}
                          </span>
                          <span className="block text-xs text-zinc-500">
                            {item.name}
                          </span>
                        </td>
                        <td className="px-4 py-3">{item.total}</td>
                        <td className="px-4 py-3">{item.failures}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <p className={`${card} text-sm text-zinc-500`}>
          Loading service checks…
        </p>
      )}
    </section>
  );
}
