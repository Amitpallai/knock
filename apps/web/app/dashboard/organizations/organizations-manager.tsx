"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Environment = {
  id: string;
  name: string;
  type: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
  applicationName: string;
  workspaceName: string;
  role: "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
};

type CustomerOrganization = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
  memberCount: number;
};

type Pagination = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
};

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
});

const surface =
  "rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none";
const muted = "text-zinc-600 dark:text-zinc-400";
const label =
  "mb-1.5 block text-sm font-medium text-zinc-800 dark:text-zinc-200";
const field =
  "h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60 dark:border-white/10 dark:bg-[#151521] dark:text-white dark:placeholder:text-zinc-600";
const ghostBtn =
  "inline-flex h-9 items-center justify-center rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5";

function safeDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : dateFormatter.format(date);
}

export default function OrganizationsManager({
  environments,
}: {
  environments: Environment[];
}) {
  const [environmentId, setEnvironmentId] = useState(
    environments[0]?.id ?? "",
  );
  const [organizations, setOrganizations] = useState<CustomerOrganization[]>(
    [],
  );
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const selectedEnvironment = useMemo(
    () => environments.find((item) => item.id === environmentId),
    [environments, environmentId],
  );

  const groups = useMemo(() => {
    const map = new Map<string, Environment[]>();

    for (const environment of environments) {
      const key = `${environment.workspaceName} / ${environment.applicationName}`;
      map.set(key, [...(map.get(key) ?? []), environment]);
    }

    return Array.from(map.entries());
  }, [environments]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);

    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  const loadOrganizations = useCallback(
    async (signal: AbortSignal) => {
      if (!environmentId) {
        setOrganizations([]);
        setPagination(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");

      const params = new URLSearchParams({
        page: String(page),
        pageSize: "25",
      });

      if (search) params.set("search", search);

      try {
        const response = await fetch(
          `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/organizations?${params.toString()}`,
          { cache: "no-store", signal },
        );

        const result = await response.json();

        if (!response.ok) {
          throw new Error(
            result.error || "Unable to load customer organizations.",
          );
        }

        setOrganizations(result.organizations ?? []);
        setPagination(result.pagination ?? null);
      } catch (err) {
        if (signal.aborted) return;

        setOrganizations([]);
        setPagination(null);
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load customer organizations.",
        );
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [environmentId, page, search],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadOrganizations(controller.signal);

    return () => controller.abort();
  }, [loadOrganizations]);

  function changeEnvironment(value: string) {
    setEnvironmentId(value);
    setPage(1);
    setOrganizations([]);
    setPagination(null);
    setError("");
  }

  if (environments.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center dark:border-white/15">
        <h2 className="font-semibold text-zinc-900 dark:text-white">
          No accessible environments
        </h2>
        <p className={`mx-auto mt-2 max-w-md text-sm ${muted}`}>
          Customer organization access is available to workspace owners and
          admins. Join a workspace or ask an owner to grant you the appropriate
          role.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-zinc-900 dark:text-zinc-100">
      <section className={`${surface} grid gap-4 p-4 md:grid-cols-2`}>
        <div>
          <label htmlFor="organizations-environment" className={label}>
            Environment
          </label>
          <select
            id="organizations-environment"
            value={environmentId}
            onChange={(event) => changeEnvironment(event.target.value)}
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
        </div>

        <div>
          <label htmlFor="organizations-search" className={label}>
            Search organizations
          </label>
          <input
            id="organizations-search"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            maxLength={200}
            placeholder="Search by organization name or slug..."
            className={field}
          />
        </div>

        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
          {selectedEnvironment && (
            <p className={`flex items-center gap-2 text-sm ${muted}`}>
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${typeDots[selectedEnvironment.type]}`}
              />
              {selectedEnvironment.workspaceName} /{" "}
              {selectedEnvironment.applicationName} /{" "}
              {typeLabels[selectedEnvironment.type]}
            </p>
          )}
          <span className="text-xs text-zinc-500">
            Read-only · Environment scoped
          </span>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError("")}
            className="shrink-0 text-xs font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <section className={`${surface} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-4 dark:border-white/10">
          <div>
            <h2 className="font-semibold text-zinc-900 dark:text-white">
              Customer organizations
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              {pagination
                ? `${pagination.total.toLocaleString()} organizations`
                : "Organizations in the selected environment"}
            </p>
          </div>
          <span className="text-xs text-zinc-500">
            Customer directory
          </span>
        </div>

        {loading ? (
          <div
            aria-busy="true"
            className="divide-y divide-zinc-200 dark:divide-white/10"
          >
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="flex items-center gap-3 px-5 py-5">
                <div className="size-10 animate-pulse rounded-xl bg-zinc-200 dark:bg-white/10" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-40 animate-pulse rounded bg-zinc-200 dark:bg-white/10" />
                  <div className="h-3 w-56 max-w-full animate-pulse rounded bg-zinc-100 dark:bg-white/5" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="p-10 text-center">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              The organization directory could not be loaded.
            </p>
            <button
              type="button"
              onClick={() => {
                const controller = new AbortController();
                void loadOrganizations(controller.signal);
              }}
              className={`${ghostBtn} mt-4`}
            >
              Retry
            </button>
          </div>
        ) : organizations.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-medium text-zinc-900 dark:text-white">
              {search
                ? "No organizations match your search"
                : "No customer organizations yet"}
            </h3>
            <p className={`mx-auto mt-2 max-w-sm text-sm ${muted}`}>
              {search
                ? "Try another organization name or slug."
                : "Organizations created by customers in this environment will appear here."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500 dark:border-white/10">
                  <th scope="col" className="px-5 py-3 font-medium">
                    Organization
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Slug
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Members
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Created
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Organization ID
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-white/10">
                {organizations.map((organization) => (
                  <tr key={organization.id} className="align-middle">
                    <td className="px-5 py-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-sm font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                          {organization.name.charAt(0).toUpperCase()}
                        </span>
                        <span className="truncate font-medium text-zinc-900 dark:text-white">
                          {organization.name}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-4">
                      <span className="font-mono text-xs text-zinc-600 dark:text-zinc-400">
                        {organization.slug}
                      </span>
                    </td>
                    <td className="px-3 py-4">
                      <span className="inline-flex min-w-8 items-center justify-center rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:bg-white/5 dark:text-zinc-300">
                        {organization.memberCount.toLocaleString()}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-4 text-zinc-600 dark:text-zinc-400">
                      {safeDate(organization.createdAt)}
                    </td>
                    <td className="px-5 py-4">
                      <span
                        title={organization.id}
                        className="block max-w-40 truncate font-mono text-xs text-zinc-500"
                      >
                        {organization.id}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && pagination && pagination.totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 px-5 py-4 dark:border-white/10">
            <p className="text-xs text-zinc-500">
              Page {pagination.page} of {pagination.totalPages} ·{" "}
              {pagination.total.toLocaleString()} organizations
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!pagination.hasPreviousPage}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                className={ghostBtn}
              >
                Previous
              </button>
              <button
                type="button"
                disabled={!pagination.hasNextPage}
                onClick={() => setPage((current) => current + 1)}
                className={ghostBtn}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
