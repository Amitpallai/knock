"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import WebhookDeliveryHistory from "./webhook-delivery-history";

type Environment = {
  id: string;
  name: string;
  type: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
  applicationName: string;
  workspaceName: string;
  role: "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
};

type WebhookEndpoint = {
  id: string;
  environmentId: string;
  url: string;
  secretVersion: number;
  enabled: boolean;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type SecretNotice = {
  title: string;
  secret: string;
};

type Props = {
  environments: Environment[];
};

const surface =
  "rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/[0.03] dark:shadow-none";

const muted = "text-zinc-600 dark:text-zinc-400";

const label =
  "mb-1.5 block text-sm font-medium text-zinc-800 dark:text-zinc-200";

const field =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60 dark:border-white/10 dark:bg-[#151521] dark:text-white dark:placeholder:text-zinc-600";

const primaryBtn =
  "inline-flex h-10 items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50";

const secondaryBtn =
  "inline-flex h-10 items-center justify-center rounded-lg border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:text-zinc-200 dark:hover:bg-white/5";

const ghostBtn =
  "inline-flex h-8 items-center justify-center rounded-lg border border-zinc-300 px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5";

const dangerBtn =
  "inline-flex h-8 items-center justify-center rounded-lg border border-red-200 px-3 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:border-red-500/20 dark:text-red-300 dark:hover:bg-red-500/10";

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

function formatDate(value: string | null) {
  if (!value) return "Never";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

async function readResponse(response: Response) {
  const body = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : typeof body?.message === "string"
          ? body.message
          : "The request could not be completed.",
    );
  }

  return body;
}

export default function WebhooksManager({ environments }: Props) {
  const [environmentId, setEnvironmentId] = useState(
    environments[0]?.id ?? "",
  );
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [url, setUrl] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editingUrl, setEditingUrl] = useState("");
  const [historyEndpointId, setHistoryEndpointId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [secretNotice, setSecretNotice] = useState<SecretNotice | null>(null);
  const [copied, setCopied] = useState(false);

  const requestId = useRef(0);

  const selectedEnvironment = useMemo(
    () => environments.find((item) => item.id === environmentId),
    [environments, environmentId],
  );

  const canManage =
    selectedEnvironment !== undefined &&
    ["OWNER", "ADMIN", "DEVELOPER"].includes(selectedEnvironment.role);

  const endpointUrl = environmentId
    ? `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/webhooks`
    : "";

  const groups = useMemo(() => {
    const result = new Map<string, Environment[]>();

    for (const environment of environments) {
      const key = `${environment.workspaceName} / ${environment.applicationName}`;
      const items = result.get(key) ?? [];
      items.push(environment);
      result.set(key, items);
    }

    return Array.from(result.entries());
  }, [environments]);

  const loadEndpoints = useCallback(async () => {
    if (!endpointUrl) {
      setEndpoints([]);
      return;
    }

    const currentRequest = ++requestId.current;
    setLoading(true);
    setError("");

    try {
      const response = await fetch(endpointUrl, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });

      const body = await readResponse(response);

      if (currentRequest === requestId.current) {
        setEndpoints(Array.isArray(body.endpoints) ? body.endpoints : []);
      }
    } catch (err) {
      if (currentRequest === requestId.current) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load webhook endpoints.",
        );
        setEndpoints([]);
      }
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
      }
    }
  }, [endpointUrl]);

  useEffect(() => {
    setEndpoints([]);
    setNotice("");
    setError("");
    setSecretNotice(null);
    setEditingId("");
    setUrl("");
    void loadEndpoints();

    return () => {
      requestId.current++;
    };
  }, [loadEndpoints]);

  async function createEndpoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!endpointUrl || !canManage || !url.trim()) return;

    setSubmitting(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(endpointUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ url: url.trim() }),
        cache: "no-store",
      });

      const body = await readResponse(response);

      if (!body.endpoint || typeof body.secret !== "string") {
        throw new Error("The endpoint was created, but its secret was not returned.");
      }

      setUrl("");
      setSecretNotice({
        title: "Webhook endpoint created",
        secret: body.secret,
      });
      setCopied(false);
      setNotice("Webhook endpoint created successfully.");
      await loadEndpoints();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to create endpoint.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function updateEndpoint(
    endpoint: WebhookEndpoint,
    changes: { url?: string; enabled?: boolean },
  ) {
    if (!endpointUrl || !canManage) return;

    setBusyId(endpoint.id);
    setError("");
    setNotice("");

    try {
      const response = await fetch(
        `${endpointUrl}/${encodeURIComponent(endpoint.id)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(changes),
          cache: "no-store",
        },
      );

      await readResponse(response);

      setEditingId("");
      setEditingUrl("");
      setNotice("Webhook endpoint updated.");
      await loadEndpoints();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update endpoint.",
      );
    } finally {
      setBusyId("");
    }
  }

  async function rotateSecret(endpoint: WebhookEndpoint) {
    if (!endpointUrl || !canManage) return;

    const confirmed = window.confirm(
      `Rotate the signing secret for ${endpoint.url}?\n\nThe old secret will stop working. You will need to update your receiving service.`,
    );

    if (!confirmed) return;

    setBusyId(endpoint.id);
    setError("");
    setNotice("");

    try {
      const response = await fetch(
        `${endpointUrl}/${encodeURIComponent(endpoint.id)}/rotate-secret`,
        {
          method: "POST",
          cache: "no-store",
          headers: { Accept: "application/json" },
        },
      );

      const body = await readResponse(response);

      if (typeof body.secret !== "string") {
        throw new Error("The new signing secret was not returned.");
      }

      setSecretNotice({
        title: "Webhook secret rotated",
        secret: body.secret,
      });
      setCopied(false);
      setNotice("Signing secret rotated successfully.");
      await loadEndpoints();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to rotate secret.",
      );
    } finally {
      setBusyId("");
    }
  }

  async function deleteEndpoint(endpoint: WebhookEndpoint) {
    if (!endpointUrl || !canManage) return;

    const confirmed = window.confirm(
      `Delete this webhook endpoint?\n\n${endpoint.url}\n\nPending deliveries for this endpoint will also be removed.`,
    );

    if (!confirmed) return;

    setBusyId(endpoint.id);
    setError("");
    setNotice("");

    try {
      const response = await fetch(
        `${endpointUrl}/${encodeURIComponent(endpoint.id)}`,
        {
          method: "DELETE",
          cache: "no-store",
          headers: { Accept: "application/json" },
        },
      );

      await readResponse(response);

      setEndpoints((current) =>
        current.filter((item) => item.id !== endpoint.id),
      );
      setNotice("Webhook endpoint deleted.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to delete endpoint.",
      );
    } finally {
      setBusyId("");
    }
  }

  async function copySecret() {
    if (!secretNotice) return;

    try {
      await navigator.clipboard.writeText(secretNotice.secret);
      setCopied(true);
    } catch {
      setError("Unable to copy the secret. Select and copy it manually.");
    }
  }

  function closeSecretNotice() {
    setSecretNotice(null);
    setCopied(false);
  }

  if (environments.length === 0) {
    return (
      <section className={`${surface} p-8 text-center`}>
        <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-zinc-100 text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <span className="text-xl">⌁</span>
        </div>
        <h2 className="mt-4 text-lg font-semibold text-zinc-950 dark:text-white">
          No environments available
        </h2>
        <p className={`mx-auto mt-2 max-w-md text-sm ${muted}`}>
          Create an application and environment before configuring webhook endpoints.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className={`${surface} p-5 sm:p-6`}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 flex-1">
            <label htmlFor="webhook-environment" className={label}>
              Environment
            </label>
            <select
              id="webhook-environment"
              value={environmentId}
              onChange={(event) => setEnvironmentId(event.target.value)}
              className={field}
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
            {selectedEnvironment && (
              <p className={`mt-2 flex items-center gap-2 text-xs ${muted}`}>
                <span
                  className={`size-2 rounded-full ${typeDots[selectedEnvironment.type]}`}
                />
                {typeLabels[selectedEnvironment.type]}
                <span>·</span>
                {selectedEnvironment.applicationName}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => void loadEndpoints()}
            disabled={loading}
            className={secondaryBtn}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      {secretNotice && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 dark:border-amber-500/30 dark:bg-amber-500/[0.08]">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="font-semibold text-amber-950 dark:text-amber-200">
                {secretNotice.title}
              </h2>
              <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">
                Copy this signing secret now. It will not be shown again.
              </p>
            </div>
            <button
              type="button"
              onClick={closeSecretNotice}
              className={ghostBtn}
            >
              Dismiss
            </button>
          </div>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              readOnly
              value={secretNotice.secret}
              aria-label="One-time webhook signing secret"
              className={`${field} font-mono`}
            />
            <button
              type="button"
              onClick={() => void copySecret()}
              className={primaryBtn}
            >
              {copied ? "Copied" : "Copy secret"}
            </button>
          </div>
          <p className="mt-3 text-xs text-amber-800 dark:text-amber-300">
            Store this value securely in your receiving service. Do not share it or commit it to source control.
          </p>
        </section>
      )}

      {canManage && (
        <section className={`${surface} p-5 sm:p-6`}>
          <div>
            <h2 className="text-base font-semibold text-zinc-950 dark:text-white">
              Add endpoint
            </h2>
            <p className={`mt-1 text-sm ${muted}`}>
              Configure an HTTPS URL that will receive events from this environment.
            </p>
          </div>

          <form
            onSubmit={(event) => void createEndpoint(event)}
            className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="min-w-0 flex-1">
              <label htmlFor="new-webhook-url" className={label}>
                Destination URL
              </label>
              <input
                id="new-webhook-url"
                type="url"
                required
                maxLength={2048}
                placeholder="https://api.example.com/webhooks/knock"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                className={field}
              />
            </div>
            <button
              type="submit"
              disabled={submitting || !url.trim()}
              className={primaryBtn}
            >
              {submitting ? "Creating..." : "Create endpoint"}
            </button>
          </form>
        </section>
      )}

      <section className={`${surface} overflow-hidden`}>
        <div className="flex flex-col gap-2 border-b border-zinc-200 px-5 py-5 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold text-zinc-950 dark:text-white">
              Configured endpoints
            </h2>
            <p className={`mt-1 text-sm ${muted}`}>
              {endpoints.length} {endpoints.length === 1 ? "endpoint" : "endpoints"} in this environment
            </p>
          </div>
          <span className={`text-xs ${muted}`}>
            Signing secrets are never included in endpoint listings.
          </span>
        </div>

        {loading && endpoints.length === 0 ? (
          <div className={`p-10 text-center text-sm ${muted}`}>
            Loading webhook endpoints...
          </div>
        ) : endpoints.length === 0 ? (
          <div className="p-10 text-center">
            <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-zinc-100 text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <span className="text-xl">⌁</span>
            </div>
            <h3 className="mt-4 font-semibold text-zinc-950 dark:text-white">
              No webhook endpoints yet
            </h3>
            <p className={`mx-auto mt-2 max-w-md text-sm ${muted}`}>
              {canManage
                ? "Create an endpoint to start receiving application events."
                : "There are no configured webhook endpoints in this environment."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-200 dark:divide-white/10">
            {endpoints.map((endpoint) => {
              const busy = busyId === endpoint.id;
              const editing = editingId === endpoint.id;

              return (
                <article key={endpoint.id} className="p-5 sm:p-6">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`size-2 rounded-full ${
                            endpoint.enabled ? "bg-emerald-500" : "bg-zinc-400"
                          }`}
                        />
                        <span
                          className={`text-xs font-semibold ${
                            endpoint.enabled
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-zinc-500 dark:text-zinc-400"
                          }`}
                        >
                          {endpoint.enabled ? "Enabled" : "Disabled"}
                        </span>
                        <span className="rounded-md border border-zinc-200 px-2 py-0.5 text-xs text-zinc-600 dark:border-white/10 dark:text-zinc-400">
                          Secret v{endpoint.secretVersion}
                        </span>
                      </div>

                      {editing ? (
                        <form
                          className="mt-3 flex flex-col gap-2 sm:flex-row"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void updateEndpoint(endpoint, {
                              url: editingUrl.trim(),
                            });
                          }}
                        >
                          <input
                            type="url"
                            required
                            maxLength={2048}
                            value={editingUrl}
                            onChange={(event) => setEditingUrl(event.target.value)}
                            className={field}
                            aria-label="Edit webhook URL"
                          />
                          <button
                            type="submit"
                            disabled={busy || !editingUrl.trim()}
                            className={primaryBtn}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEditingId("");
                              setEditingUrl("");
                            }}
                            className={secondaryBtn}
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <p className="mt-3 break-all font-mono text-sm text-zinc-950 dark:text-zinc-100">
                          {endpoint.url}
                        </p>
                      )}

                      <div className={`mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs ${muted}`}>
                        <span>Created: {formatDate(endpoint.createdAt)}</span>
                        <span>Last triggered: {formatDate(endpoint.lastTriggeredAt)}</span>
                      </div>
                    </div>

                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                        <button
                          type="button"
                          disabled={busy || editing}
                          onClick={() =>
                            setHistoryEndpointId((current) =>
                              current === endpoint.id ? "" : endpoint.id,
                            )
                          }
                          className={ghostBtn}
                        >
                          {historyEndpointId === endpoint.id
                            ? "Hide delivery history"
                            : "Delivery history"}
                        </button>

                        {!editing && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEditingId(endpoint.id);
                              setEditingUrl(endpoint.url);
                            }}
                            className={ghostBtn}
                          >
                            Edit URL
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busy || editing}
                          onClick={() =>
                            void updateEndpoint(endpoint, {
                              enabled: !endpoint.enabled,
                            })
                          }
                          className={ghostBtn}
                        >
                          {busy
                            ? "Working..."
                            : endpoint.enabled
                              ? "Disable"
                              : "Enable"}
                        </button>

                        <button
                          type="button"
                          disabled={busy || editing}
                          onClick={() => void rotateSecret(endpoint)}
                          className={ghostBtn}
                        >
                          Rotate secret
                        </button>

                        <button
                          type="button"
                          disabled={busy || editing}
                          onClick={() => void deleteEndpoint(endpoint)}
                          className={dangerBtn}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                  {historyEndpointId === endpoint.id && (
                    <WebhookDeliveryHistory
                      environmentId={environmentId}
                      endpointId={endpoint.id}
                    />
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-white/10 dark:bg-white/[0.02]">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          About webhook delivery
        </h3>
        <p className={`mt-1 text-sm leading-6 ${muted}`}>
          Enabled endpoints receive events generated for this environment.
          Requests are signed so your service can verify their authenticity.
          Keep your signing secret private and verify signatures before processing events.
        </p>
      </section>
    </div>
  );
}
