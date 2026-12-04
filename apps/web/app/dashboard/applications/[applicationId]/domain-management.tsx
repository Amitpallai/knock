"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Domain = {
  id: string;
  hostname: string;
  isVerified: boolean;
  verifiedAt: Date | string | null;
  createdAt: Date | string;
};

type Environment = {
  id: string;
  name: string;
  type: string;
  domains: Domain[];
};

type Challenge = {
  domainId: string;
  hostname: string;
  record: {
    type: "TXT";
    name: string;
    value: string;
    ttl: number;
  };
  expiresAt: string;
};

type Props = {
  environments: Environment[];
};

export function DomainManagement({ environments }: Props) {
  const router = useRouter();

  const [hostnames, setHostnames] = useState<Record<string, string>>({});
  const [challenges, setChallenges] = useState<Record<string, Challenge>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function addDomain(environmentId: string) {
    const hostname = hostnames[environmentId]?.trim();

    if (!hostname) {
      setError("Enter a domain hostname.");
      return;
    }

    setLoading(environmentId);
    setError("");
    setSuccess("");

    try {
      const response = await fetch("/api/v1/platform/domains", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ environmentId, hostname }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to add domain.");
      }

      setHostnames((current) => ({
        ...current,
        [environmentId]: "",
      }));

      setSuccess(`${data.domain.hostname} added successfully.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add domain.");
    } finally {
      setLoading(null);
    }
  }

  async function removeDomain(domain: Domain) {
    const confirmed = window.confirm(
      `Are you sure you want to remove ${domain.hostname}?`,
    );

    if (!confirmed) return;

    setLoading(domain.id);
    setError("");
    setSuccess("");

    try {
      const response = await fetch(
        `/api/v1/platform/domains/${encodeURIComponent(domain.id)}`,
        {
          method: "DELETE",
          credentials: "same-origin",
        },
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to remove domain.");
      }

      setChallenges((current) => {
        const next = { ...current };
        delete next[domain.id];
        return next;
      });

      setSuccess(`${domain.hostname} removed successfully.`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove domain.");
    } finally {
      setLoading(null);
    }
  }

  async function requestVerification(domain: Domain) {
    setLoading(domain.id);
    setError("");
    setSuccess("");

    try {
      const response = await fetch(
        `/api/v1/platform/domains/${encodeURIComponent(domain.id)}/verification`,
        {
          method: "POST",
          credentials: "same-origin",
        },
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Unable to request verification.");
      }

      setChallenges((current) => ({
        ...current,
        [domain.id]: data.challenge as Challenge,
      }));

      setSuccess(`DNS verification instructions created for ${domain.hostname}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to request verification.",
      );
    } finally {
      setLoading(null);
    }
  }

  async function verifyDomain(domain: Domain) {
    setLoading(domain.id);
    setError("");
    setSuccess("");

    try {
      const response = await fetch(
        `/api/v1/platform/domains/${encodeURIComponent(domain.id)}/verification/verify`,
        {
          method: "POST",
          credentials: "same-origin",
        },
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "DNS verification failed.");
      }

      setChallenges((current) => {
        const next = { ...current };
        delete next[domain.id];
        return next;
      });

      setSuccess(`${domain.hostname} has been verified successfully.`);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "DNS verification failed.",
      );
    } finally {
      setLoading(null);
    }
  }

  async function copyValue(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setSuccess(`${label} copied to clipboard.`);
      setError("");
    } catch {
      setError("Unable to copy. Please select and copy the value manually.");
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold">Domain management</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Add domains, configure DNS ownership verification, and manage
          verified domains.
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600"
        >
          {error}
        </p>
      )}

      {success && (
        <p
          role="status"
          className="rounded-md border border-green-500/30 bg-green-500/10 p-3 text-sm text-green-600"
        >
          {success}
        </p>
      )}

      {environments.map((environment) => (
        <div
          key={environment.id}
          className="space-y-4 rounded-xl border p-5"
        >
          <div>
            <h3 className="font-semibold">{environment.name}</h3>
            <p className="text-xs text-muted-foreground">
              {environment.type} environment
            </p>
          </div>

          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(event) => {
              event.preventDefault();
              void addDomain(environment.id);
            }}
          >
            <input
              type="text"
              value={hostnames[environment.id] ?? ""}
              onChange={(event) =>
                setHostnames((current) => ({
                  ...current,
                  [environment.id]: event.target.value,
                }))
              }
              placeholder="auth.example.com"
              aria-label={`Domain for ${environment.name}`}
              maxLength={253}
              className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
            />

            <button
              type="submit"
              disabled={loading !== null}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading === environment.id ? "Adding..." : "Add domain"}
            </button>
          </form>

          {environment.domains.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No domains have been added to this environment.
            </p>
          ) : (
            <div className="divide-y">
              {environment.domains.map((domain) => {
                const challenge = challenges[domain.id];

                return (
                  <div key={domain.id} className="space-y-4 py-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="break-all text-sm font-medium">
                          {domain.hostname}
                        </p>

                        <p className="mt-1 text-xs text-muted-foreground">
                          {domain.isVerified
                            ? `Verified${domain.verifiedAt ? ` on ${new Date(domain.verifiedAt).toLocaleDateString()}` : ""}`
                            : "Not verified"}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <span
                          className={
                            domain.isVerified
                              ? "text-xs font-medium text-green-600"
                              : "text-xs font-medium text-amber-600"
                          }
                        >
                          {domain.isVerified ? "Verified" : "Pending"}
                        </span>

                        {!domain.isVerified && (
                          <button
                            type="button"
                            disabled={loading !== null}
                            onClick={() => void requestVerification(domain)}
                            className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
                          >
                            {loading === domain.id && !challenge
                              ? "Requesting..."
                              : "Request verification"}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={loading !== null}
                          onClick={() => void removeDomain(domain)}
                          className="rounded-md border border-red-500/30 px-3 py-1.5 text-xs text-red-600 hover:bg-red-500/10 disabled:opacity-50"
                        >
                          {loading === domain.id ? "Processing..." : "Remove"}
                        </button>
                      </div>
                    </div>

                    {challenge && !domain.isVerified && (
                      <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
                        <div>
                          <h4 className="text-sm font-semibold">
                            DNS TXT verification
                          </h4>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Add this TXT record in your domain DNS provider.
                            DNS propagation may take some time.
                          </p>
                          <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
                            Important: Copy and save the TXT value before leaving
                            or refreshing this page. The challenge is displayed
                            only once and is not stored in plain text. If you lose
                            it, request a new challenge after the 60-second
                            cooldown.
                          </p>
                        </div>

                        <div className="space-y-2">
                          <label className="text-xs font-medium">
                            Record type
                          </label>
                          <div className="flex items-center justify-between gap-2 rounded-md border bg-background p-3">
                            <code className="text-sm">TXT</code>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <label className="text-xs font-medium">
                            Record name / host
                          </label>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <code className="min-w-0 flex-1 break-all rounded-md border bg-background p-3 text-xs">
                              {challenge.record.name}
                            </code>
                            <button
                              type="button"
                              onClick={() =>
                                void copyValue(
                                  challenge.record.name,
                                  "Record name",
                                )
                              }
                              className="rounded-md border px-3 py-2 text-xs hover:bg-muted"
                            >
                              Copy name
                            </button>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <label className="text-xs font-medium">
                            TXT value
                          </label>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <code className="min-w-0 flex-1 break-all rounded-md border bg-background p-3 text-xs">
                              {challenge.record.value}
                            </code>
                            <button
                              type="button"
                              onClick={() =>
                                void copyValue(
                                  challenge.record.value,
                                  "TXT value",
                                )
                              }
                              className="rounded-md border px-3 py-2 text-xs hover:bg-muted"
                            >
                              Copy value
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <p className="text-xs text-muted-foreground">
                            TTL: {challenge.record.ttl} seconds
                            {" � "}
                            Expires:{" "}
                            {new Date(challenge.expiresAt).toLocaleString()}
                          </p>

                          <button
                            type="button"
                            disabled={loading !== null}
                            onClick={() => void verifyDomain(domain)}
                            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                          >
                            {loading === domain.id
                              ? "Checking DNS..."
                              : "Verify DNS"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
