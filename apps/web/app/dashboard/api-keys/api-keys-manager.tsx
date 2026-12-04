"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

type Environment = {
  id: string;
  name: string;
  type: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
  applicationName: string;
  workspaceName: string;
  role: "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
};

type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

type Status = "active" | "expired" | "revoked";
type Filter = "all" | "active" | "inactive";

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const relativeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

const typeLabels: Record<Environment["type"], string> = {
  DEVELOPMENT: "Development",
  STAGING: "Staging",
  PRODUCTION: "Production",
};

const typeDots: Record<Environment["type"], string> = {
  DEVELOPMENT: "bg-sky-500",
  STAGING: "bg-amber-500",
  PRODUCTION: "bg-emerald-500",
};

const expiryPresets = [
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
  { label: "1 year", days: 365 },
];

// Shared theme-aware class strings
const surface =
  "rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none";
const muted = "text-zinc-600 dark:text-zinc-400";
const label = "mb-1.5 block text-sm font-medium text-zinc-800 dark:text-zinc-200";
const field =
  "w-full rounded-lg border border-zinc-300 bg-white text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60 dark:border-white/10 dark:bg-[#151521] dark:text-white dark:placeholder:text-zinc-600";
const primaryBtn =
  "inline-flex h-10 items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50";
const ghostBtn =
  "h-8 rounded-lg border border-zinc-300 px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5";
const dangerBtn =
  "h-8 rounded-lg border border-red-200 px-3 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:border-red-500/20 dark:text-red-300 dark:hover:bg-red-500/10";
const dangerSolidBtn =
  "h-8 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-500 disabled:opacity-50";

const statusStyles: Record<Status, string> = {
  active:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300",
  expired:
    "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300",
  revoked:
    "border-red-200 bg-red-50 text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300",
};

const statusLabels: Record<Status, string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};

function keyStatus(apiKey: ApiKey): Status {
  if (apiKey.revokedAt) return "revoked";
  if (apiKey.expiresAt && new Date(apiKey.expiresAt).getTime() <= Date.now()) {
    return "expired";
  }
  return "active";
}

function relativeTime(value: string) {
  const diff = new Date(value).getTime() - Date.now();
  const abs = Math.abs(diff);
  const minute = 60_000;
  const hour = 3_600_000;
  const day = 86_400_000;

  if (abs < hour) return relativeFormatter.format(Math.round(diff / minute), "minute");
  if (abs < day) return relativeFormatter.format(Math.round(diff / hour), "hour");
  if (abs < 60 * day) return relativeFormatter.format(Math.round(diff / day), "day");
  return relativeFormatter.format(Math.round(diff / (30 * day)), "month");
}

function toLocalInputValue(date: Date) {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

export default function ApiKeysManager({
  environments,
}: {
  environments: Environment[];
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [name, setName] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialogError, setDialogError] = useState("");

  const selectedEnvironment = useMemo(
    () => environments.find((item) => item.id === environmentId),
    [environments, environmentId],
  );

  const canManage =
    selectedEnvironment?.role === "OWNER" ||
    selectedEnvironment?.role === "ADMIN" ||
    selectedEnvironment?.role === "DEVELOPER";

  const groups = useMemo(() => {
    const map = new Map<string, Environment[]>();
    for (const environment of environments) {
      const key = `${environment.workspaceName} / ${environment.applicationName}`;
      map.set(key, [...(map.get(key) ?? []), environment]);
    }
    return Array.from(map.entries());
  }, [environments]);

  const counts = useMemo(() => {
    const active = apiKeys.filter((key) => keyStatus(key) === "active").length;
    return { all: apiKeys.length, active, inactive: apiKeys.length - active };
  }, [apiKeys]);

  const visibleKeys = useMemo(
    () =>
      apiKeys.filter((key) => {
        if (filter === "all") return true;
        const isActive = keyStatus(key) === "active";
        return filter === "active" ? isActive : !isActive;
      }),
    [apiKeys, filter],
  );

  function resetMessages() {
    setError("");
    setNotice("");
  }

  async function loadKeys() {
    if (!environmentId) {
      setApiKeys([]);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/api-keys`,
        { cache: "no-store" },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to load API keys.");
      }

      setApiKeys(result.apiKeys ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load API keys.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadKeys();
    // loadKeys intentionally follows the selected environment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environmentId]);

  function openDialog() {
    setDialogError("");
    setSecret("");
    setCopied(false);
    dialogRef.current?.showModal();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDialogError("");

    if (!environmentId || name.trim().length < 2) {
      setDialogError("Enter a key name with at least 2 characters.");
      return;
    }

    setCreating(true);

    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/api-keys`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
          }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to create API key.");
      }

      setSecret(result.secret);
      setName("");
      setExpiresAt("");
      await loadKeys();
    } catch (err) {
      setDialogError(
        err instanceof Error ? err.message : "Unable to create API key.",
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(apiKey: ApiKey) {
    resetMessages();
    setBusyId(apiKey.id);

    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/api-keys/${encodeURIComponent(apiKey.id)}`,
        { method: "DELETE" },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to revoke API key.");
      }

      setNotice(`${apiKey.name} was revoked. Anything using it will stop working.`);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to revoke API key.");
    } finally {
      setBusyId("");
      setConfirmId("");
    }
  }

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      setDialogError("Clipboard access failed. Select the key and copy it manually.");
    }
  }

  if (environments.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center dark:border-white/15">
        <h2 className="font-semibold text-zinc-900 dark:text-white">
          No environments yet
        </h2>
        <p className={`mx-auto mt-2 max-w-sm text-sm ${muted}`}>
          Create an application first. Its environments will show up here so you can generate keys for them.
        </p>
      </div>
    );
  }

  const filterBtn = (value: Filter, text: string, count: number) => (
    <button
      type="button"
      onClick={() => setFilter(value)}
      aria-pressed={filter === value}
      className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 ${
        filter === value
          ? "bg-white text-zinc-900 shadow-sm dark:bg-white/10 dark:text-white dark:shadow-none"
          : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
      }`}
    >
      {text}
      <span className="text-xs font-normal text-zinc-500">{count}</span>
    </button>
  );

  return (
    <div className="space-y-6 text-zinc-900 dark:text-zinc-100">
      {/* Toolbar: environment + create */}
      <section className={`${surface} flex flex-col gap-4 p-4 md:flex-row md:items-end md:justify-between`}>
        <div className="w-full md:max-w-lg">
          <label htmlFor="api-key-environment" className={label}>
            Environment
          </label>
          <select
            id="api-key-environment"
            value={environmentId}
            onChange={(event) => {
              setEnvironmentId(event.target.value);
              setConfirmId("");
              setFilter("all");
              resetMessages();
            }}
            className={`h-11 px-3 text-sm ${field}`}
          >
            {groups.map(([group, items]) => (
              <optgroup key={group} label={group}>
                {items.map((environment) => (
                  <option key={environment.id} value={environment.id}>
                    {environment.name} ({typeLabels[environment.type]})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {selectedEnvironment && (
            <p className={`flex items-center gap-2 text-sm ${muted}`}>
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${typeDots[selectedEnvironment.type]}`}
              />
              {typeLabels[selectedEnvironment.type]}
            </p>
          )}
          {canManage ? (
            <button type="button" onClick={openDialog} className={primaryBtn}>
              Create API key
            </button>
          ) : (
            <p className="text-sm text-zinc-500">
              Your role cannot create keys here.
            </p>
          )}
        </div>
      </section>

      {(error || notice) && (
        <div
          role={error ? "alert" : "status"}
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            error
              ? "border-red-200 bg-red-50 text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"
              : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300"
          }`}
        >
          <span>{error || notice}</span>
          <button
            type="button"
            onClick={resetMessages}
            className="shrink-0 text-xs font-medium underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Keys */}
      <section className={`${surface} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-3 dark:border-white/10">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
              Keys in {selectedEnvironment?.name}
            </h2>
            <p className="text-xs text-zinc-500">
              The full secret is only shown once, when you create it.
            </p>
          </div>

          <div
            role="group"
            aria-label="Filter keys"
            className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 dark:border-white/10 dark:bg-white/3"
          >
            {filterBtn("all", "All", counts.all)}
            {filterBtn("active", "Active", counts.active)}
            {filterBtn("inactive", "Inactive", counts.inactive)}
          </div>
        </div>

        {loading ? (
          <ul aria-busy="true" className="divide-y divide-zinc-200 dark:divide-white/10">
            {[0, 1, 2].map((item) => (
              <li key={item} className="flex items-center justify-between px-5 py-5">
                <div className="space-y-2">
                  <div className="h-4 w-40 animate-pulse rounded bg-zinc-200 dark:bg-white/10" />
                  <div className="h-3 w-56 animate-pulse rounded bg-zinc-100 dark:bg-white/5" />
                </div>
                <div className="h-6 w-16 animate-pulse rounded-full bg-zinc-100 dark:bg-white/5" />
              </li>
            ))}
          </ul>
        ) : visibleKeys.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-medium text-zinc-900 dark:text-white">
              {apiKeys.length === 0
                ? "No API keys in this environment"
                : "No keys match this filter"}
            </h3>
            <p className={`mx-auto mt-2 max-w-xs text-sm ${muted}`}>
              {apiKeys.length === 0
                ? canManage
                  ? "Create a key to connect your application to this environment."
                  : "Ask an owner, admin or developer to create a key for you."
                : "Try another filter to see the rest of your keys."}
            </p>
            {apiKeys.length === 0 && canManage && (
              <button type="button" onClick={openDialog} className={`${primaryBtn} mt-5`}>
                Create API key
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-180 text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500 dark:border-white/10">
                  <th scope="col" className="px-5 py-3 font-medium">Key</th>
                  <th scope="col" className="px-3 py-3 font-medium">Status</th>
                  <th scope="col" className="px-3 py-3 font-medium">Last used</th>
                  <th scope="col" className="px-3 py-3 font-medium">Expires</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-white/10">
                {visibleKeys.map((apiKey) => {
                  const status = keyStatus(apiKey);
                  const busy = busyId === apiKey.id;
                  const confirming = confirmId === apiKey.id;
                  const expiresSoon =
                    status === "active" &&
                    apiKey.expiresAt &&
                    new Date(apiKey.expiresAt).getTime() - Date.now() < 14 * 86_400_000;

                  return (
                    <tr key={apiKey.id} className="align-top">
                      <td className="px-5 py-4">
                        <p className="font-medium text-zinc-900 dark:text-white">
                          {apiKey.name}
                        </p>
                        <p className="mt-1 break-all font-mono text-xs text-zinc-500">
                          {apiKey.prefix}••••••••
                        </p>
                        <p className="mt-1 text-xs text-zinc-400 dark:text-zinc-600">
                          Created {dateFormatter.format(new Date(apiKey.createdAt))}
                        </p>
                      </td>
                      <td className="px-3 py-4">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusStyles[status]}`}
                        >
                          {statusLabels[status]}
                        </span>
                      </td>
                      <td
                        className="px-3 py-4 text-zinc-700 dark:text-zinc-300"
                        title={
                          apiKey.lastUsedAt
                            ? dateTimeFormatter.format(new Date(apiKey.lastUsedAt))
                            : undefined
                        }
                      >
                        {apiKey.lastUsedAt ? relativeTime(apiKey.lastUsedAt) : "Never"}
                      </td>
                      <td className="px-3 py-4 text-zinc-700 dark:text-zinc-300">
                        {apiKey.expiresAt ? (
                          <>
                            {dateFormatter.format(new Date(apiKey.expiresAt))}
                            {expiresSoon && (
                              <span className="mt-0.5 block text-xs text-amber-600 dark:text-amber-300">
                                Expires {relativeTime(apiKey.expiresAt)}
                              </span>
                            )}
                          </>
                        ) : (
                          "Never"
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {canManage && status !== "revoked" ? (
                            confirming ? (
                              <>
                                <span className="text-xs text-zinc-600 dark:text-zinc-400">
                                  Cannot be undone.
                                </span>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRevoke(apiKey)}
                                  className={dangerSolidBtn}
                                >
                                  {busy ? "Revoking..." : "Revoke key"}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmId("")}
                                  className={ghostBtn}
                                >
                                  Keep
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmId(apiKey.id)}
                                className={dangerBtn}
                              >
                                Revoke
                              </button>
                            )
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Create / reveal dialog */}
      <dialog
        ref={dialogRef}
        onCancel={(event) => {
          // Don't let Escape discard a secret the person hasn't copied yet.
          if (secret) event.preventDefault();
        }}
        onClose={() => {
          setSecret("");
          setCopied(false);
          setDialogError("");
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-xl backdrop:bg-black/50 dark:border-white/10 dark:bg-[#11111b] dark:text-zinc-100"
      >
        {secret ? (
          <div className="p-6">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">
              Copy your new API key
            </h2>
            <p className={`mt-1 text-sm ${muted}`}>
              This is the only time the full key is shown. Store it somewhere safe and never commit it to source control.
            </p>

            <input
              aria-label="New API key secret"
              readOnly
              value={secret}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-4 h-11 w-full rounded-lg border border-amber-300 bg-amber-50 px-3 font-mono text-xs text-zinc-900 dark:border-amber-500/30 dark:bg-amber-500/6 dark:text-white"
            />

            {dialogError && (
              <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-300">
                {dialogError}
              </p>
            )}

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={closeDialog} className={`${ghostBtn} h-10 px-4 text-sm`}>
                {copied ? "Done" : "I have saved it"}
              </button>
              <button
                type="button"
                onClick={() => void copySecret()}
                className="h-10 rounded-lg bg-amber-500 px-5 text-sm font-semibold text-black transition hover:bg-amber-400"
              >
                {copied ? "Copied" : "Copy key"}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreate} className="p-6">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">
              Create API key
            </h2>
            <p className={`mt-1 text-sm ${muted}`}>
              For {selectedEnvironment?.applicationName}, {selectedEnvironment?.name}.
            </p>

            <div className="mt-5 space-y-4">
              <div>
                <label htmlFor="api-key-name" className={label}>
                  Key name
                </label>
                <input
                  id="api-key-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  minLength={2}
                  maxLength={80}
                  required
                  placeholder="Production backend"
                  disabled={creating}
                  className={`h-11 px-3 text-sm ${field}`}
                />
              </div>

              <div>
                <label htmlFor="api-key-expiry" className={label}>
                  Expiration <span className="font-normal text-zinc-500">(optional)</span>
                </label>
                <input
                  id="api-key-expiry"
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(event) => setExpiresAt(event.target.value)}
                  disabled={creating}
                  className={`h-11 px-3 text-sm ${field}`}
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  {expiryPresets.map((preset) => (
                    <button
                      key={preset.days}
                      type="button"
                      disabled={creating}
                      onClick={() =>
                        setExpiresAt(
                          toLocalInputValue(
                            new Date(Date.now() + preset.days * 86_400_000),
                          ),
                        )
                      }
                      className="rounded-md border border-zinc-200 px-2 py-1 text-xs text-zinc-700 transition hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5"
                    >
                      {preset.label}
                    </button>
                  ))}
                  {expiresAt && (
                    <button
                      type="button"
                      onClick={() => setExpiresAt("")}
                      className="rounded-md px-2 py-1 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                    >
                      No expiry
                    </button>
                  )}
                </div>
              </div>
            </div>

            {selectedEnvironment?.type === "PRODUCTION" && (
              <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                This is a production environment. Keys created here can access live user data.
              </p>
            )}

            {dialogError && (
              <p role="alert" className="mt-4 text-sm text-red-600 dark:text-red-300">
                {dialogError}
              </p>
            )}

            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeDialog}
                disabled={creating}
                className={`${ghostBtn} h-10 px-4 text-sm`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating || name.trim().length < 2}
                className={primaryBtn}
              >
                {creating ? "Generating..." : "Generate API key"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}