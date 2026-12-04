"use client";

import {
  useCallback,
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

type ServiceAccount = {
  id: string;
  name: string;
  clientId: string;
  secretPrefix: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

type SecretResult = {
  serviceAccount: ServiceAccount;
  clientSecret: string;
};

type Status = "active" | "expired" | "revoked";
type Filter = "all" | "active" | "inactive";
type Pending = { id: string; action: "revoke" | "rotate" } | null;

const availableScopes = [
  { value: "profile:read", label: "Read profile", description: "Access profile information" },
  { value: "email:read", label: "Read email", description: "Access email addresses" },
];

const expiryPresets = [
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
  { label: "1 year", days: 365 },
];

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

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const relativeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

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

function getStatus(account: ServiceAccount): Status {
  if (account.revokedAt) return "revoked";
  if (account.expiresAt && new Date(account.expiresAt).getTime() <= Date.now()) {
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

function safeDate(value: string | null, formatter: Intl.DateTimeFormat) {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : formatter.format(date);
}

function toLocalInputValue(date: Date) {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

export default function ServiceAccountsManager({
  environments,
}: {
  environments: Environment[];
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  const [accounts, setAccounts] = useState<ServiceAccount[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["profile:read"]);
  const [expiresAt, setExpiresAt] = useState("");
  const [secretResult, setSecretResult] = useState<SecretResult | null>(null);
  const [copied, setCopied] = useState("");

  const selectedEnvironment = useMemo(
    () => environments.find((environment) => environment.id === environmentId),
    [environments, environmentId],
  );

  const canManage =
    selectedEnvironment !== undefined &&
    ["OWNER", "ADMIN", "DEVELOPER"].includes(selectedEnvironment.role);

  const endpoint = environmentId
    ? `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/service-accounts`
    : "";

  const groups = useMemo(() => {
    const map = new Map<string, Environment[]>();
    for (const environment of environments) {
      const key = `${environment.workspaceName} / ${environment.applicationName}`;
      map.set(key, [...(map.get(key) ?? []), environment]);
    }
    return Array.from(map.entries());
  }, [environments]);

  const counts = useMemo(() => {
    const active = accounts.filter((account) => getStatus(account) === "active").length;
    return { all: accounts.length, active, inactive: accounts.length - active };
  }, [accounts]);

  const visibleAccounts = useMemo(
    () =>
      accounts.filter((account) => {
        if (filter === "all") return true;
        const isActive = getStatus(account) === "active";
        return filter === "active" ? isActive : !isActive;
      }),
    [accounts, filter],
  );

  const loadAccounts = useCallback(async () => {
    if (!endpoint) {
      setAccounts([]);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          payload.error?.message || payload.message || "Unable to load service accounts.",
        );
      }

      setAccounts(Array.isArray(payload.serviceAccounts) ? payload.serviceAccounts : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load service accounts.");
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    setSecretResult(null);
    setNotice("");
    setError("");
    setPending(null);
    void loadAccounts();
  }, [loadAccounts]);

  async function readError(response: Response, fallback: string) {
    const payload = await response.json().catch(() => ({}));
    return payload.error?.message || payload.message || fallback;
  }

  function resetMessages() {
    setError("");
    setNotice("");
  }

  function openCreateDialog() {
    setDialogError("");
    setSecretResult(null);
    setCopied("");
    dialogRef.current?.showModal();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!endpoint || !canManage) return;

    setSubmitting(true);
    setDialogError("");

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          scopes,
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        }),
      });

      if (!response.ok) {
        throw new Error(await readError(response, "Unable to create service account."));
      }

      const result = (await response.json()) as SecretResult;
      setSecretResult(result);
      setName("");
      setExpiresAt("");
      setScopes(["profile:read"]);
      await loadAccounts();
    } catch (cause) {
      setDialogError(
        cause instanceof Error ? cause.message : "Unable to create service account.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function revokeAccount(account: ServiceAccount) {
    if (!endpoint || !canManage) return;

    resetMessages();
    setBusyId(account.id);

    try {
      const response = await fetch(`${endpoint}/${encodeURIComponent(account.id)}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        throw new Error(await readError(response, "Unable to revoke service account."));
      }

      setNotice(`${account.name} was revoked. Anything using its credentials will stop working.`);
      await loadAccounts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to revoke service account.");
    } finally {
      setBusyId("");
      setPending(null);
    }
  }

  async function rotateSecret(account: ServiceAccount) {
    if (!endpoint || !canManage) return;

    resetMessages();
    setBusyId(account.id);

    try {
      const response = await fetch(
        `${endpoint}/${encodeURIComponent(account.id)}/rotate-secret`,
        { method: "POST" },
      );

      if (!response.ok) {
        throw new Error(await readError(response, "Unable to rotate client secret."));
      }

      const result = (await response.json()) as SecretResult;
      setDialogError("");
      setCopied("");
      setSecretResult(result);
      dialogRef.current?.showModal();
      await loadAccounts();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to rotate client secret.");
    } finally {
      setBusyId("");
      setPending(null);
    }
  }

  async function copyValue(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied(""), 1800);
    } catch {
      setError("Clipboard access failed. Select and copy the value manually.");
    }
  }

  function toggleScope(value: string) {
    setScopes((current) =>
      current.includes(value)
        ? current.filter((scope) => scope !== value)
        : [...current, value],
    );
  }

  if (environments.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center dark:border-white/15">
        <h2 className="font-semibold text-zinc-900 dark:text-white">No environments yet</h2>
        <p className={`mx-auto mt-2 max-w-sm text-sm ${muted}`}>
          Create an application first. Its environments will show up here so you can add service accounts.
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

  const credentialRow = (title: string, value: string, key: string, buttonText: string) => (
    <div>
      <p className="mb-1.5 text-sm font-medium text-zinc-800 dark:text-zinc-200">{title}</p>
      <div className="flex gap-2">
        <input
          aria-label={title}
          readOnly
          value={value}
          onFocus={(event) => event.currentTarget.select()}
          className="h-10 min-w-0 flex-1 rounded-lg border border-amber-300 bg-amber-50 px-3 font-mono text-xs text-zinc-900 dark:border-amber-500/30 dark:bg-amber-500/6 dark:text-white"
        />
        <button
          type="button"
          onClick={() => void copyValue(value, key)}
          className="h-10 shrink-0 rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5"
        >
          {copied === key ? "Copied" : buttonText}
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-6 text-zinc-900 dark:text-zinc-100">
      {/* Toolbar */}
      <section className={`${surface} flex flex-col gap-4 p-4 md:flex-row md:items-end md:justify-between`}>
        <div className="w-full md:max-w-lg">
          <label htmlFor="service-account-environment" className={label}>
            Environment
          </label>
          <select
            id="service-account-environment"
            value={environmentId}
            onChange={(event) => {
              setEnvironmentId(event.target.value);
              setFilter("all");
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
            <button type="button" onClick={openCreateDialog} className={primaryBtn}>
              Create service account
            </button>
          ) : (
            <p className="text-sm text-zinc-500">
              Your role can view accounts but not change them.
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

      {/* Accounts */}
      <section className={`${surface} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-3 dark:border-white/10">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
              Service accounts in {selectedEnvironment?.name}
            </h2>
            <p className="text-xs text-zinc-500">
              Machine credentials for backend services. The secret is shown once.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Filter service accounts"
              className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 dark:border-white/10 dark:bg-white/3"
            >
              {filterBtn("all", "All", counts.all)}
              {filterBtn("active", "Active", counts.active)}
              {filterBtn("inactive", "Inactive", counts.inactive)}
            </div>
            <button
              type="button"
              onClick={() => void loadAccounts()}
              disabled={loading || !environmentId}
              className={`${ghostBtn} h-9`}
            >
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </div>

        {loading && accounts.length === 0 ? (
          <ul aria-busy="true" className="divide-y divide-zinc-200 dark:divide-white/10">
            {[0, 1, 2].map((item) => (
              <li key={item} className="flex items-center justify-between px-5 py-5">
                <div className="space-y-2">
                  <div className="h-4 w-40 animate-pulse rounded bg-zinc-200 dark:bg-white/10" />
                  <div className="h-3 w-64 animate-pulse rounded bg-zinc-100 dark:bg-white/5" />
                </div>
                <div className="h-6 w-16 animate-pulse rounded-full bg-zinc-100 dark:bg-white/5" />
              </li>
            ))}
          </ul>
        ) : visibleAccounts.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-medium text-zinc-900 dark:text-white">
              {accounts.length === 0
                ? "No service accounts in this environment"
                : "No accounts match this filter"}
            </h3>
            <p className={`mx-auto mt-2 max-w-xs text-sm ${muted}`}>
              {accounts.length === 0
                ? canManage
                  ? "Create one to give a backend service its own credentials and scopes."
                  : "Ask an owner, admin or developer to create one for you."
                : "Try another filter to see the rest of your accounts."}
            </p>
            {accounts.length === 0 && canManage && (
              <button type="button" onClick={openCreateDialog} className={`${primaryBtn} mt-5`}>
                Create service account
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-215 text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500 dark:border-white/10">
                  <th scope="col" className="px-5 py-3 font-medium">Account</th>
                  <th scope="col" className="px-3 py-3 font-medium">Status</th>
                  <th scope="col" className="px-3 py-3 font-medium">Scopes</th>
                  <th scope="col" className="px-3 py-3 font-medium">Last used</th>
                  <th scope="col" className="px-3 py-3 font-medium">Expires</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-white/10">
                {visibleAccounts.map((account) => {
                  const status = getStatus(account);
                  const active = status === "active";
                  const busy = busyId === account.id;
                  const action = pending?.id === account.id ? pending.action : null;
                  const expiresSoon =
                    active &&
                    account.expiresAt &&
                    new Date(account.expiresAt).getTime() - Date.now() < 14 * 86_400_000;

                  return (
                    <tr key={account.id} className="align-top">
                      <td className="px-5 py-4">
                        <p className="font-medium text-zinc-900 dark:text-white">{account.name}</p>
                        <p className="mt-1 flex items-center gap-2">
                          <span className="break-all font-mono text-xs text-zinc-500">
                            {account.clientId}
                          </span>
                          <button
                            type="button"
                            onClick={() => void copyValue(account.clientId, `id-${account.id}`)}
                            className="shrink-0 text-xs font-medium text-violet-700 hover:underline dark:text-violet-300"
                          >
                            {copied === `id-${account.id}` ? "Copied" : "Copy ID"}
                          </button>
                        </p>
                        <p className="mt-1 font-mono text-xs text-zinc-400 dark:text-zinc-600">
                          Secret {account.secretPrefix}••••••••
                        </p>
                        <p className="mt-1 text-xs text-zinc-400 dark:text-zinc-600">
                          Created {safeDate(account.createdAt, dateFormatter)}
                        </p>
                      </td>
                      <td className="px-3 py-4">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusStyles[status]}`}
                        >
                          {statusLabels[status]}
                        </span>
                      </td>
                      <td className="px-3 py-4">
                        <div className="flex max-w-56 flex-wrap gap-1.5">
                          {account.scopes.length === 0 ? (
                            <span className="text-xs text-zinc-500">None</span>
                          ) : (
                            account.scopes.map((scope) => (
                              <span
                                key={scope}
                                className="rounded-md bg-violet-50 px-2 py-1 font-mono text-xs text-violet-700 dark:bg-violet-500/10 dark:text-violet-300"
                              >
                                {scope}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td
                        className="px-3 py-4 text-zinc-700 dark:text-zinc-300"
                        title={
                          account.lastUsedAt
                            ? safeDate(account.lastUsedAt, dateTimeFormatter)
                            : undefined
                        }
                      >
                        {account.lastUsedAt ? relativeTime(account.lastUsedAt) : "Never"}
                      </td>
                      <td className="px-3 py-4 text-zinc-700 dark:text-zinc-300">
                        {account.expiresAt ? (
                          <>
                            {safeDate(account.expiresAt, dateFormatter)}
                            {expiresSoon && (
                              <span className="mt-0.5 block text-xs text-amber-600 dark:text-amber-300">
                                Expires {relativeTime(account.expiresAt)}
                              </span>
                            )}
                          </>
                        ) : (
                          "Never"
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {canManage && active ? (
                            action ? (
                              <>
                                <span className="max-w-44 text-right text-xs text-zinc-600 dark:text-zinc-400">
                                  {action === "rotate"
                                    ? "The old secret stops working."
                                    : "This cannot be undone."}
                                </span>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void (action === "rotate"
                                      ? rotateSecret(account)
                                      : revokeAccount(account))
                                  }
                                  className={dangerSolidBtn}
                                >
                                  {busy
                                    ? "Working..."
                                    : action === "rotate"
                                      ? "Rotate"
                                      : "Revoke"}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setPending(null)}
                                  className={ghostBtn}
                                >
                                  Keep
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setPending({ id: account.id, action: "rotate" })}
                                  className={ghostBtn}
                                >
                                  Rotate secret
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPending({ id: account.id, action: "revoke" })}
                                  className={dangerBtn}
                                >
                                  Revoke
                                </button>
                              </>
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
          // Don't let Escape discard credentials that haven't been copied yet.
          if (secretResult) event.preventDefault();
        }}
        onClose={() => {
          setSecretResult(null);
          setCopied("");
          setDialogError("");
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-xl backdrop:bg-black/50 dark:border-white/10 dark:bg-[#11111b] dark:text-zinc-100"
      >
        {secretResult ? (
          <div className="space-y-4 p-6">
            <div>
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">
                Copy credentials for {secretResult.serviceAccount.name}
              </h2>
              <p className={`mt-1 text-sm ${muted}`}>
                The client secret is only shown here. Store it somewhere safe before you close this window.
              </p>
            </div>

            {credentialRow("Client ID", secretResult.serviceAccount.clientId, "clientId", "Copy ID")}
            {credentialRow("Client secret", secretResult.clientSecret, "secret", "Copy secret")}

            {dialogError && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-300">
                {dialogError}
              </p>
            )}

            <div className="flex justify-end pt-2">
              <button type="button" onClick={closeDialog} className={primaryBtn}>
                I have saved them
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={createAccount} className="p-6">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">
              Create service account
            </h2>
            <p className={`mt-1 text-sm ${muted}`}>
              Give a backend service its own credentials with only the scopes it needs.
            </p>

            <div className="mt-5 space-y-5">
              <div>
                <label htmlFor="service-account-name" className={label}>
                  Name
                </label>
                <input
                  id="service-account-name"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Orders backend"
                  disabled={submitting}
                  className={`h-11 px-3 text-sm ${field}`}
                />
              </div>

              <fieldset>
                <legend className={label}>Scopes</legend>
                <div className="space-y-2">
                  {availableScopes.map((scope) => (
                    <label
                      key={scope.value}
                      className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-200 p-3 transition hover:bg-zinc-50 has-checked:border-violet-500 has-checked:bg-violet-50/60 dark:border-white/10 dark:hover:bg-white/5 dark:has-checked:bg-violet-500/10"
                    >
                      <input
                        type="checkbox"
                        checked={scopes.includes(scope.value)}
                        onChange={() => toggleScope(scope.value)}
                        disabled={submitting}
                        className="mt-1 accent-violet-600"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-zinc-900 dark:text-white">
                          {scope.label}
                        </span>
                        <span className="mt-0.5 block text-xs text-zinc-500">
                          {scope.description}
                        </span>
                        <code className="mt-1 block text-xs text-violet-700 dark:text-violet-300">
                          {scope.value}
                        </code>
                      </span>
                    </label>
                  ))}
                </div>
                {scopes.length === 0 && (
                  <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    Select at least one scope.
                  </p>
                )}
              </fieldset>

              <div>
                <label htmlFor="service-account-expiry" className={label}>
                  Expiration <span className="font-normal text-zinc-500">(optional)</span>
                </label>
                <input
                  id="service-account-expiry"
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(event) => setExpiresAt(event.target.value)}
                  disabled={submitting}
                  className={`h-11 px-3 text-sm ${field}`}
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  {expiryPresets.map((preset) => (
                    <button
                      key={preset.days}
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        setExpiresAt(
                          toLocalInputValue(new Date(Date.now() + preset.days * 86_400_000)),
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
                This is a production environment. These credentials can access live user data.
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
                disabled={submitting}
                className={`${ghostBtn} h-10 px-4 text-sm`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !name.trim() || scopes.length === 0}
                className={primaryBtn}
              >
                {submitting ? "Creating..." : "Create service account"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}