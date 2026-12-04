"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Environment = {
  id: string;
  name: string;
  type: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
  applicationName: string;
  workspaceName: string;
  role: "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
};

type SigningKey = {
  id: string;
  kid: string;
  algorithm: string;
  active: boolean;
  createdAt: string;
  expiresAt: string | null;
  rotatedAt: string | null;
};

type KeyState = "active" | "rotated" | "deactivated";
type Pending = { action: "rotate" } | { action: "deactivate"; id: string } | null;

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

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

// Shared theme-aware class strings (same set as the service accounts manager)
const surface =
  "rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none";
const muted = "text-zinc-600 dark:text-zinc-400";
const label = "mb-1.5 block text-sm font-medium text-zinc-800 dark:text-zinc-200";
const field =
  "w-full rounded-lg border border-zinc-300 bg-white text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60 dark:border-white/10 dark:bg-[#151521] dark:text-white dark:placeholder:text-zinc-600";
const primaryBtn =
  "inline-flex h-10 items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50";
const secondaryBtn =
  "inline-flex h-10 items-center justify-center rounded-lg border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:text-zinc-200 dark:hover:bg-white/5";
const ghostBtn =
  "h-8 rounded-lg border border-zinc-300 px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5";
const dangerBtn =
  "h-8 rounded-lg border border-red-200 px-3 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:border-red-500/20 dark:text-red-300 dark:hover:bg-red-500/10";
const dangerSolidBtn =
  "h-8 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-500 disabled:opacity-50";

const stateStyles: Record<KeyState, string> = {
  active:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300",
  rotated:
    "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300",
  deactivated:
    "border-zinc-200 bg-zinc-100 text-zinc-600 dark:border-white/10 dark:bg-white/5 dark:text-zinc-400",
};

const stateLabels: Record<KeyState, string> = {
  active: "Active",
  rotated: "Rotated",
  deactivated: "Deactivated",
};

function getKeyState(key: SigningKey): KeyState {
  if (key.active) return "active";
  return key.rotatedAt ? "rotated" : "deactivated";
}

function safeDate(value: string | null, empty: string) {
  if (!value) return empty;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : dateFormatter.format(date);
}

export default function SigningKeysManager({
  environments,
}: {
  environments: Environment[];
}) {
  const requestId = useRef(0);

  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  const [keys, setKeys] = useState<SigningKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const selectedEnvironment = useMemo(
    () => environments.find((item) => item.id === environmentId),
    [environments, environmentId],
  );

  const canManage =
    selectedEnvironment?.role === "OWNER" ||
    selectedEnvironment?.role === "ADMIN" ||
    selectedEnvironment?.role === "DEVELOPER";

  const basePath = environmentId
    ? `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/signing-keys`
    : "";

  const jwksPath = environmentId
    ? `/api/v1/public/environments/${encodeURIComponent(environmentId)}/jwks`
    : "";

  const groups = useMemo(() => {
    const map = new Map<string, Environment[]>();
    for (const environment of environments) {
      const key = `${environment.workspaceName} / ${environment.applicationName}`;
      map.set(key, [...(map.get(key) ?? []), environment]);
    }
    return Array.from(map.entries());
  }, [environments]);

  const hasActiveKey = keys.some((key) => key.active);

  const loadKeys = useCallback(async () => {
    if (!basePath) {
      setKeys([]);
      return;
    }

    const id = ++requestId.current;
    setLoading(true);
    setError("");

    try {
      const response = await fetch(basePath, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Unable to load signing keys.");
      if (id !== requestId.current) return; // a newer request replaced this one
      setKeys(result.signingKeys ?? []);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof Error ? err.message : "Unable to load signing keys.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [basePath]);

  useEffect(() => {
    setKeys([]);
    setPending(null);
    void loadKeys();
  }, [loadKeys]);

  async function performAction(
    path: string,
    method: "POST" | "DELETE",
    successMessage: string,
  ) {
    setWorking(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Signing-key operation failed.");
      setNotice(successMessage);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Signing-key operation failed.");
    } finally {
      setWorking(false);
      setPending(null);
    }
  }

  function createKey() {
    if (!basePath) return;
    void performAction(basePath, "POST", "A new RS256 signing key has been created.");
  }

  function rotateKey() {
    if (!basePath) return;
    void performAction(
      `${basePath}/rotate`,
      "POST",
      "Signing key rotated. The previous public key stays in the JWKS.",
    );
  }

  function deactivateKey(key: SigningKey) {
    if (!basePath) return;
    void performAction(
      `${basePath}/${encodeURIComponent(key.id)}`,
      "DELETE",
      "Signing key deactivated.",
    );
  }

  async function copyJwksUrl() {
    if (!jwksPath) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${jwksPath}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Clipboard access failed. Select and copy the URL manually.");
    }
  }

  function dismissMessages() {
    setError("");
    setNotice("");
  }

  if (environments.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center dark:border-white/15">
        <h2 className="font-semibold text-zinc-900 dark:text-white">No environments yet</h2>
        <p className={`mx-auto mt-2 max-w-sm text-sm ${muted}`}>
          Create an application first. Its environments will show up here so you can manage signing keys.
        </p>
      </div>
    );
  }

  const rotatePending = pending?.action === "rotate";

  return (
    <section className="space-y-6 text-zinc-900 dark:text-zinc-100">
      {/* Environment picker */}
      <div className={`${surface} flex flex-col gap-4 p-4 md:flex-row md:items-end md:justify-between`}>
        <div className="w-full md:max-w-lg">
          <label htmlFor="signing-environment" className={label}>
            Environment
          </label>
          <select
            id="signing-environment"
            value={environmentId}
            onChange={(event) => {
              setEnvironmentId(event.target.value);
              dismissMessages();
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
          <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-sm ${muted}`}>
            <span className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${typeDots[selectedEnvironment.type]}`}
              />
              {typeLabels[selectedEnvironment.type]}
            </span>
            <span className="capitalize">Your role: {selectedEnvironment.role.toLowerCase()}</span>
          </div>
        )}
      </div>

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
            onClick={dismissMessages}
            className="shrink-0 text-xs font-medium underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* JWKS URL */}
      <div className={`${surface} p-5`}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
              Public JSON Web Key Set
            </h2>
            <p className={`mt-1 text-sm ${muted}`}>
              Point your application at this URL so it can verify tokens.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void copyJwksUrl()}
            disabled={!environmentId}
            className={`${secondaryBtn} h-9`}
          >
            {copied ? "Copied" : "Copy JWKS URL"}
          </button>
        </div>
        <code className="mt-4 block overflow-x-auto whitespace-nowrap rounded-lg border border-zinc-200 bg-zinc-100 p-3 font-mono text-xs text-violet-700 dark:border-white/10 dark:bg-black/30 dark:text-violet-300">
          {origin}
          {jwksPath}
        </code>
      </div>

      {/* Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <button
          type="button"
          onClick={createKey}
          disabled={!canManage || working}
          className={primaryBtn}
        >
          {working && !pending ? "Working..." : "Generate signing key"}
        </button>

        {rotatePending ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-xs ${muted}`}>
              The old public key stays in the JWKS for verification.
            </span>
            <button
              type="button"
              disabled={working}
              onClick={rotateKey}
              className={dangerSolidBtn}
            >
              {working ? "Rotating..." : "Rotate"}
            </button>
            <button
              type="button"
              disabled={working}
              onClick={() => setPending(null)}
              className={ghostBtn}
            >
              Keep current
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setPending({ action: "rotate" })}
            disabled={!canManage || working || !hasActiveKey}
            className={secondaryBtn}
          >
            Rotate active key
          </button>
        )}

        {!canManage && (
          <p className="text-xs text-zinc-500">
            Your role can view keys but not change them.
          </p>
        )}
      </div>

      {/* Keys list */}
      <div className={`${surface} overflow-hidden`}>
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-5 py-4 dark:border-white/10">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
              Signing keys
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              {keys.length} {keys.length === 1 ? "key" : "keys"} in this environment
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadKeys()}
            disabled={loading}
            className={`${ghostBtn} h-9`}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {loading && keys.length === 0 ? (
          <ul aria-busy="true" className="divide-y divide-zinc-200 dark:divide-white/10">
            {[0, 1].map((item) => (
              <li key={item} className="space-y-3 p-5">
                <div className="h-4 w-56 animate-pulse rounded bg-zinc-200 dark:bg-white/10" />
                <div className="h-3 w-72 animate-pulse rounded bg-zinc-100 dark:bg-white/5" />
              </li>
            ))}
          </ul>
        ) : keys.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-medium text-zinc-900 dark:text-white">No signing keys yet</h3>
            <p className={`mx-auto mt-2 max-w-xs text-sm ${muted}`}>
              {canManage
                ? "Generate a key so this environment can sign tokens."
                : "Ask an owner, admin or developer to generate one."}
            </p>
            {canManage && (
              <button
                type="button"
                onClick={createKey}
                disabled={working}
                className={`${primaryBtn} mt-5`}
              >
                Generate signing key
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-white/10">
            {keys.map((key) => {
              const state = getKeyState(key);
              const confirmingDeactivate =
                pending?.action === "deactivate" && pending.id === key.id;

              return (
                <li key={key.id} className="space-y-3 p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="break-all font-mono text-sm font-medium text-zinc-900 dark:text-white">
                        {key.kid}
                      </span>
                      <span className="rounded-md border border-zinc-200 px-2 py-0.5 font-mono text-xs text-zinc-600 dark:border-white/10 dark:text-zinc-400">
                        {key.algorithm}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${stateStyles[state]}`}
                      >
                        {stateLabels[state]}
                      </span>
                    </div>

                    {canManage && key.active && (
                      <div className="flex flex-wrap items-center gap-2">
                        {confirmingDeactivate ? (
                          <>
                            <span className={`max-w-56 text-xs ${muted}`}>
                              Removed from the JWKS immediately. Tokens signed with it may stop verifying.
                            </span>
                            <button
                              type="button"
                              disabled={working}
                              onClick={() => deactivateKey(key)}
                              className={dangerSolidBtn}
                            >
                              {working ? "Working..." : "Deactivate"}
                            </button>
                            <button
                              type="button"
                              disabled={working}
                              onClick={() => setPending(null)}
                              className={ghostBtn}
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={working}
                            onClick={() => setPending({ action: "deactivate", id: key.id })}
                            className={dangerBtn}
                          >
                            Deactivate
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <dl className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
                    {[
                      ["Created", safeDate(key.createdAt, "Unknown")],
                      ["Rotated", safeDate(key.rotatedAt, "Never")],
                      ["Expires", safeDate(key.expiresAt, "No expiry")],
                    ].map(([term, value]) => (
                      <div key={term} className="flex gap-2">
                        <dt className="w-16 shrink-0 text-zinc-500">{term}</dt>
                        <dd className="text-zinc-700 dark:text-zinc-300">{value}</dd>
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <dt className="w-16 shrink-0 text-zinc-500">ID</dt>
                      <dd className="break-all font-mono text-zinc-700 dark:text-zinc-300">
                        {key.id}
                      </dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}