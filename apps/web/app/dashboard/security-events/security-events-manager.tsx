"use client";

import { useCallback, useEffect, useState } from "react";

type Environment = {
  id: string;
  name: string;
  type: string;
  applicationName: string;
  workspaceName: string;
};

type SecurityEvent = {
  id: string;
  userId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  outcome: string;
  riskScore: number;
  suspicious: boolean;
  impossibleTravel: boolean;
  trustedDevice: boolean;
  createdAt: string;
};

const field =
  "h-10 rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#151521]";

export default function SecurityEventsManager({
  environments,
}: {
  environments: Environment[];
}) {
  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  const [period, setPeriod] = useState("7d");
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!environmentId) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/security-events?period=${period}`,
        { cache: "no-store" },
      );
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error || "Unable to load security events.");
      setEvents(body.events);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to load security events.",
      );
    } finally {
      setLoading(false);
    }
  }, [environmentId, period]);

  useEffect(() => {
    void load();
  }, [load]);

  if (environments.length === 0) {
    return (
      <p className="rounded-xl border border-zinc-200 p-5 text-sm text-zinc-600 dark:border-white/10 dark:text-zinc-400">
        No environments with security-event access are available to your
        account.
      </p>
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="grid gap-1 text-sm font-medium">
          Environment
          <select
            className={field}
            value={environmentId}
            onChange={(event) => setEnvironmentId(event.target.value)}
          >
            {environments.map((environment) => (
              <option key={environment.id} value={environment.id}>
                {environment.workspaceName} / {environment.applicationName} /{" "}
                {environment.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Period
          <select
            className={field}
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
          >
            <option value="1d">Last 24 hours</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </label>
        <button
          type="button"
          className={`${field} self-end`}
          onClick={() => void load()}
          disabled={loading}
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/10">
        <table className="w-full min-w-[800px] text-left text-sm">
          <thead className="bg-zinc-50 text-xs uppercase text-zinc-500 dark:bg-white/5">
            <tr>
              <th className="px-4 py-3">Time</th>
              <th className="px-4 py-3">Outcome</th>
              <th className="px-4 py-3">Risk</th>
              <th className="px-4 py-3">Signals</th>
              <th className="px-4 py-3">User</th>
              <th className="px-4 py-3">IP address</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-white/10">
            {events.map((event) => (
              <tr key={event.id}>
                <td className="whitespace-nowrap px-4 py-3">
                  {new Date(event.createdAt).toLocaleString()}
                </td>
                <td className="px-4 py-3">{event.outcome}</td>
                <td className="px-4 py-3">{event.riskScore}/100</td>
                <td className="px-4 py-3">
                  {[
                    event.suspicious && "Suspicious",
                    event.impossibleTravel && "Impossible travel",
                    event.trustedDevice && "Trusted device",
                  ]
                    .filter(Boolean)
                    .join(", ") || "—"}
                </td>
                <td className="max-w-40 truncate px-4 py-3">
                  {event.userId ?? "Unknown"}
                </td>
                <td className="px-4 py-3">{event.ipAddress ?? "—"}</td>
              </tr>
            ))}
            {events.length === 0 ? (
              <tr>
                <td className="px-4 py-8 text-center text-zinc-500" colSpan={6}>
                  {loading
                    ? "Loading events…"
                    : "No recorded events for this period."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-zinc-500">
        Showing at most the latest 100 events.
      </p>
    </section>
  );
}
