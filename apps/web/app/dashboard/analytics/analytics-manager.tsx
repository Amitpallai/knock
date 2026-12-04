"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Environment = {
  id: string;
  name: string;
  type: string;
  applicationName: string;
  workspaceName: string;
};

type Analytics = {
  environmentId: string;
  periodDays: number;
  retentionDays: number;
  generatedAt: string;
  totals: {
    users: number;
    activeSessions: number;
    organizations: number;
    mfaUsers: number;
    passkeyUsers: number;
    socialIdentities: number;
  };
  signIn: { successes: number; failures: number; mfaRequired: number };
  signUp: { successes: number; failures: number };
};

const cardClass =
  "rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.03] dark:shadow-none";
const fieldClass =
  "h-11 rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 dark:border-white/10 dark:bg-[#151521] dark:text-white";
const buttonClass =
  "inline-flex h-10 items-center justify-center rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5";

function readError(body: unknown, fallback: string) {
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "string"
  ) {
    return body.error;
  }
  return fallback;
}

export default function AnalyticsManager({
  environments,
}: {
  environments: Environment[];
}) {
  const [environmentId, setEnvironmentId] = useState(
    environments[0]?.id ?? "",
  );
  const [days, setDays] = useState(30);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingRetention, setSavingRetention] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const environment = useMemo(
    () => environments.find((item) => item.id === environmentId),
    [environments, environmentId],
  );
  const endpoint = `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/analytics`;

  const load = useCallback(async () => {
    if (!environmentId) {
      setAnalytics(null);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${endpoint}?days=${days}`, {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(readError(body, "Analytics unavailable."));
      if (
        typeof body !== "object" ||
        body === null ||
        !("analytics" in body)
      ) {
        throw new Error("The analytics response was invalid.");
      }
      setAnalytics(body.analytics as Analytics);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to load authentication analytics.",
      );
      setAnalytics(null);
    } finally {
      setLoading(false);
    }
  }, [days, endpoint, environmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (analytics && days > analytics.retentionDays) {
      setDays(analytics.retentionDays);
    }
  }, [analytics, days]);

  async function updateRetention(event: React.ChangeEvent<HTMLSelectElement>) {
    const retentionDays = Number(event.target.value);
    setSavingRetention(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ retentionDays }),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        throw new Error(readError(body, "Unable to update retention."));
      }
      setAnalytics((current) =>
        current ? { ...current, retentionDays } : current,
      );
      setNotice(`Analytics retention set to ${retentionDays} days.`);
      if (days > retentionDays) setDays(retentionDays);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to update analytics retention.",
      );
    } finally {
      setSavingRetention(false);
    }
  }

  function exportCsv() {
    window.location.assign(`${endpoint}?days=${days}&format=csv`);
  }

  if (environments.length === 0) {
    return (
      <div className={`${cardClass} text-sm text-zinc-600 dark:text-zinc-400`}>
        No environments are available to your workspace role.
      </div>
    );
  }

  const metrics: Array<[string, number]> = analytics
    ? [
        ["Sign-ins successful", analytics.signIn.successes],
        ["Sign-ins failed", analytics.signIn.failures],
        ["MFA challenges", analytics.signIn.mfaRequired],
        ["Sign-ups successful", analytics.signUp.successes],
        ["Sign-ups failed", analytics.signUp.failures],
        ["Customer users", analytics.totals.users],
        ["Active sessions", analytics.totals.activeSessions],
        ["Organizations", analytics.totals.organizations],
        ["MFA users", analytics.totals.mfaUsers],
        ["Passkey users", analytics.totals.passkeyUsers],
        ["Social identities", analytics.totals.socialIdentities],
      ]
    : [];

  return (
    <div className="space-y-6">
      <section className={`${cardClass} grid gap-4 md:grid-cols-3`}>
        <label className="grid gap-1.5 text-sm font-medium">
          Environment
          <select
            className={fieldClass}
            value={environmentId}
            onChange={(event) => {
              setEnvironmentId(event.target.value);
              setAnalytics(null);
              setDays(30);
            }}
          >
            {environments.map((item) => (
              <option key={item.id} value={item.id}>
                {item.workspaceName} / {item.applicationName} / {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          Reporting period
          <select
            className={fieldClass}
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            {[7, 30, 90, 180, 365]
              .filter((value) => !analytics || value <= analytics.retentionDays)
              .map((value) => (
                <option key={value} value={value}>
                  Last {value} days
                </option>
              ))}
          </select>
        </label>
        <div className="grid gap-1.5 text-sm font-medium">
          Analytics retention
          <select
            className={fieldClass}
            disabled={savingRetention}
            value={analytics?.retentionDays ?? 90}
            onChange={(event) => void updateRetention(event)}
            aria-label="Analytics retention period"
          >
            {[30, 90, 180, 365].map((value) => (
              <option key={value} value={value}>
                {value} days
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2 md:col-span-3">
          <button type="button" className={buttonClass} onClick={() => void load()}>
            Refresh
          </button>
          <button
            type="button"
            className={buttonClass}
            disabled={!analytics}
            onClick={exportCsv}
          >
            Export CSV
          </button>
          {environment ? (
            <span className="ml-auto text-xs text-zinc-500">
              {environment.type} environment
            </span>
          ) : null}
        </div>
      </section>

      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
          {notice}
        </p>
      ) : null}

      {loading ? (
        <p role="status" aria-live="polite" className="text-sm text-zinc-500">
          Loading analytics…
        </p>
      ) : analytics ? (
        <section
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          aria-label="Authentication analytics metrics"
        >
          {metrics.map(([label, value]) => (
            <article key={label} className={cardClass}>
              <h2 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
                {label}
              </h2>
              <p className="mt-3 text-3xl font-semibold tabular-nums text-zinc-950 dark:text-white">
                {value.toLocaleString()}
              </p>
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}
