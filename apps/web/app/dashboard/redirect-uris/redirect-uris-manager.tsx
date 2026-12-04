"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";

type Environment = {
  id: string;
  name: string;
  type: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
  applicationName: string;
  workspaceName: string;
  role: "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
};

type RedirectUri = {
  id: string;
  environmentId: string;
  uri: string;
  createdAt: string;
};

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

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

// Shared theme-aware class strings
const surface =
  "rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none";
const muted = "text-zinc-600 dark:text-zinc-400";
const label = "mb-1.5 block text-sm font-medium text-zinc-800 dark:text-zinc-200";
const field =
  "w-full rounded-lg border border-zinc-300 bg-white text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60 dark:border-white/10 dark:bg-[#151521] dark:text-white dark:placeholder:text-zinc-600";
const primaryBtn =
  "inline-flex h-11 shrink-0 items-center justify-center rounded-lg bg-violet-600 px-5 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50";
const ghostBtn =
  "h-8 rounded-lg border border-zinc-300 px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5";
const dangerBtn =
  "h-8 rounded-lg border border-red-200 px-3 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:border-red-500/20 dark:text-red-300 dark:hover:bg-red-500/10";
const dangerSolidBtn =
  "h-8 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-500 disabled:opacity-50";

async function readResponse(response: Response) {
  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(result.error || "The redirect URI request failed.");
  }

  return result;
}

// Hints only. The server stays the source of truth for what is accepted.
function uriHint(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.includes("*")) {
    return "Wildcards are not safe in redirect URIs. Enter the exact callback URL.";
  }

  try {
    const url = new URL(trimmed);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol === "http:" && !local) {
      return "HTTP is only allowed for localhost. Use HTTPS for this address.";
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return "Start the URL with https:// (or http:// for localhost).";
    }
    if (url.hash) {
      return "Fragments (#...) are not allowed in redirect URIs.";
    }
  } catch {
    return "Enter a full URL, for example https://app.example.com/auth/callback.";
  }

  return null;
}

export default function RedirectUrisManager({
  environments,
}: {
  environments: Environment[];
}) {
  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  const [redirectUris, setRedirectUris] = useState<RedirectUri[]>([]);
  const [uri, setUri] = useState("");
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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

  const hint = uriHint(uri);

  function resetMessages() {
    setError("");
    setNotice("");
  }

  async function loadRedirectUris() {
    if (!environmentId) {
      setRedirectUris([]);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/redirect-uris`,
        { cache: "no-store" },
      );

      const result = await readResponse(response);

      setRedirectUris(Array.isArray(result) ? result : result.redirectUris ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load redirect URIs.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRedirectUris();
    // Reload when the selected environment changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environmentId]);

  async function registerRedirectUri(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!environmentId || !canManage || working) return;

    const normalizedUri = uri.trim();

    if (!normalizedUri) {
      setError("Enter a redirect URI.");
      return;
    }

    setWorking(true);
    resetMessages();

    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/redirect-uris`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uri: normalizedUri }),
        },
      );

      await readResponse(response);

      setUri("");
      setNotice(`${normalizedUri} was added.`);
      await loadRedirectUris();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to register redirect URI.");
    } finally {
      setWorking(false);
    }
  }

  async function deleteRedirectUri(item: RedirectUri) {
    if (!environmentId || !canManage || working) return;

    setWorking(true);
    setDeletingId(item.id);
    resetMessages();

    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/redirect-uris/${encodeURIComponent(item.id)}`,
        { method: "DELETE" },
      );

      await readResponse(response);

      setNotice(`${item.uri} was removed.`);
      await loadRedirectUris();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete redirect URI.");
    } finally {
      setWorking(false);
      setDeletingId("");
      setConfirmId("");
    }
  }

  async function copyUri(item: RedirectUri) {
    try {
      await navigator.clipboard.writeText(item.uri);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId(""), 1800);
    } catch {
      setError("Clipboard access failed. Select and copy the URL manually.");
    }
  }

  if (environments.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center dark:border-white/15">
        <h2 className="font-semibold text-zinc-900 dark:text-white">No environments yet</h2>
        <p className={`mx-auto mt-2 max-w-sm text-sm ${muted}`}>
          Create an application first. Its environments will show up here so you can register callback URLs.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-zinc-900 dark:text-zinc-100">
      {/* Environment */}
      <section className={`${surface} flex flex-col gap-4 p-4 md:flex-row md:items-end md:justify-between`}>
        <div className="w-full md:max-w-lg">
          <label htmlFor="redirect-environment" className={label}>
            Environment
          </label>
          <select
            id="redirect-environment"
            value={environmentId}
            onChange={(event) => {
              setEnvironmentId(event.target.value);
              setConfirmId("");
              setUri("");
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

        {selectedEnvironment && (
          <p className={`flex items-center gap-2 text-sm ${muted}`}>
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${typeDots[selectedEnvironment.type]}`}
            />
            {typeLabels[selectedEnvironment.type]}
          </p>
        )}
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
          <span className="break-all">{error || notice}</span>
          <button
            type="button"
            onClick={resetMessages}
            className="shrink-0 text-xs font-medium underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* List with inline add */}
      <section className={`${surface} overflow-hidden`}>
        <div className="border-b border-zinc-200 px-5 py-4 dark:border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
                Redirect URIs in {selectedEnvironment?.name}
              </h2>
              <p className="text-xs text-zinc-500">
                {redirectUris.length} registered{" "}
                {redirectUris.length === 1 ? "callback" : "callbacks"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadRedirectUris()}
              disabled={loading || working}
              className={`${ghostBtn} h-9`}
            >
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>

          {canManage ? (
            <form onSubmit={registerRedirectUri} className="mt-4">
              <label htmlFor="redirect-uri" className="sr-only">
                Callback URL
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="redirect-uri"
                  type="url"
                  required
                  maxLength={2048}
                  value={uri}
                  onChange={(event) => setUri(event.target.value)}
                  placeholder="https://app.example.com/api/auth/callback"
                  disabled={working}
                  aria-describedby="redirect-uri-help"
                  className={`h-11 px-3 font-mono text-sm ${field}`}
                />
                <button
                  type="submit"
                  disabled={working || !uri.trim()}
                  className={primaryBtn}
                >
                  {working && !deletingId ? "Adding..." : "Add redirect URI"}
                </button>
              </div>
              <p
                id="redirect-uri-help"
                className={`mt-2 text-xs ${
                  hint
                    ? "text-amber-700 dark:text-amber-300"
                    : "text-zinc-500"
                }`}
              >
                {hint ??
                  "Use the exact callback URL from your app. HTTPS is required, except HTTP on localhost for local development."}
              </p>
            </form>
          ) : (
            <p className="mt-3 text-sm text-zinc-500">
              Your role can view redirect URIs but cannot add or remove them.
            </p>
          )}
        </div>

        {loading && redirectUris.length === 0 ? (
          <ul aria-busy="true" className="divide-y divide-zinc-200 dark:divide-white/10">
            {[0, 1].map((item) => (
              <li key={item} className="space-y-2 px-5 py-5">
                <div className="h-4 w-80 max-w-full animate-pulse rounded bg-zinc-200 dark:bg-white/10" />
                <div className="h-3 w-32 animate-pulse rounded bg-zinc-100 dark:bg-white/5" />
              </li>
            ))}
          </ul>
        ) : redirectUris.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-medium text-zinc-900 dark:text-white">
              No redirect URIs yet
            </h3>
            <p className={`mx-auto mt-2 max-w-sm text-sm ${muted}`}>
              Until you add a callback URL, sign-in requests from this environment will be rejected.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-white/10">
            {redirectUris.map((item) => {
              const confirming = confirmId === item.id;
              const deleting = deletingId === item.id;

              return (
                <li
                  key={item.id}
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-all font-mono text-sm text-violet-700 dark:text-violet-300">
                      {item.uri}
                    </p>
                    <p
                      className="mt-1 text-xs text-zinc-500"
                      title={dateTimeFormatter.format(new Date(item.createdAt))}
                    >
                      Added {dateFormatter.format(new Date(item.createdAt))}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    {confirming ? (
                      <>
                        <span className="max-w-56 text-xs text-zinc-600 dark:text-zinc-400">
                          Sign-in requests using this URL will be rejected.
                        </span>
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => void deleteRedirectUri(item)}
                          className={dangerSolidBtn}
                        >
                          {deleting ? "Deleting..." : "Delete"}
                        </button>
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => setConfirmId("")}
                          className={ghostBtn}
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void copyUri(item)}
                          className={ghostBtn}
                        >
                          {copiedId === item.id ? "Copied" : "Copy"}
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            disabled={working}
                            onClick={() => setConfirmId(item.id)}
                            className={dangerBtn}
                          >
                            Delete
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <aside className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-500/20 dark:bg-amber-500/5">
        <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
          Keep callbacks exact
        </h3>
        <p className="mt-1 text-xs leading-5 text-amber-900/80 dark:text-zinc-400">
          Redirect URIs are matched character for character. Do not use wildcards, and never register a callback on a domain you do not control. Deleting a URL stops it receiving authorization codes straight away.
        </p>
      </aside>
    </div>
  );
}