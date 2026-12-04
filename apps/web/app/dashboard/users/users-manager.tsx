"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

type Environment = {
  id: string;
  name: string;
  type: "DEVELOPMENT" | "STAGING" | "PRODUCTION";
  applicationName: string;
  workspaceName: string;
  role: "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
};

type CustomerUser = {
  id: string;
  email: string | null;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  emailVerifiedAt: string | null;
  disabledAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type Status =
  | "all"
  | "active"
  | "disabled"
  | "verified"
  | "unverified"
  | "deleted";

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

const statusOptions: { value: Status; label: string }[] = [
  { value: "all", label: "All users" },
  { value: "active", label: "Active" },
  { value: "disabled", label: "Disabled" },
  { value: "verified", label: "Email verified" },
  { value: "unverified", label: "Email unverified" },
  { value: "deleted", label: "Deleted (recoverable)" },
];

function safeDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : dateFormatter.format(date);
}

function displayName(user: CustomerUser) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
  return name || user.username || user.email || user.id;
}

function StatusPill({
  label,
  tone,
}: {
  label: string;
  tone: "green" | "amber" | "red" | "gray";
}) {
  const styles = {
    green:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300",
    amber:
      "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300",
    red:
      "border-red-200 bg-red-50 text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300",
    gray:
      "border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-white/10 dark:bg-white/5 dark:text-zinc-400",
  };

  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[tone]}`}
    >
      {label}
    </span>
  );
}

export default function UsersManager({
  environments,
  initialEnvironmentId,
}: {
  environments: Environment[];
  initialEnvironmentId?: string;
}) {
  const [environmentId, setEnvironmentId] = useState(() =>
    environments.some((item) => item.id === initialEnvironmentId)
      ? initialEnvironmentId ?? ""
      : environments[0]?.id ?? "",
  );
  const [users, setUsers] = useState<CustomerUser[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [status, setStatus] = useState<Status>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);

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
      setSelectedUserIds([]);
    }, 300);

    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  const loadUsers = useCallback(
    async (signal: AbortSignal) => {
      if (!environmentId) {
        setUsers([]);
        setPagination(null);
        return;
      }

      setLoading(true);
      setError("");

      const params = new URLSearchParams({
        page: String(page),
        pageSize: "25",
        status,
      });

      if (search) params.set("search", search);

      try {
        const response = await fetch(
          `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/users?${params.toString()}`,
          { cache: "no-store", signal },
        );

        const result = await response.json();

        if (!response.ok) {
          throw new Error(result.error || "Unable to load customer users.");
        }

        setUsers(result.users ?? []);
        setPagination(result.pagination ?? null);
      } catch (err) {
        if (signal.aborted) return;

        setUsers([]);
        setPagination(null);
        setError(
          err instanceof Error ? err.message : "Unable to load customer users.",
        );
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [environmentId, page, search, status],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadUsers(controller.signal);

    return () => controller.abort();
  }, [loadUsers]);

  function changeEnvironment(value: string) {
    setEnvironmentId(value);
    setPage(1);
    setSelectedUserIds([]);
    setUsers([]);
    setPagination(null);
    setError("");
  }

  async function bulkChangeAccountState(disabled: boolean) {
    const action = disabled ? "disable" : "reactivate";
    if (
      selectedUserIds.length === 0 ||
      !window.confirm(
        `Are you sure you want to ${action} ${selectedUserIds.length} selected customer accounts?`,
      )
    ) {
      return;
    }

    setUpdatingUserId("bulk");
    setError("");
    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/users/bulk`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userIds: selectedUserIds, disabled }),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Unable to update selected customers.");
      }

      setSelectedUserIds([]);
      const controller = new AbortController();
      await loadUsers(controller.signal);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update selected customers.",
      );
    } finally {
      setUpdatingUserId(null);
    }
  }

  async function exportUsers() {
    setError("");
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (status !== "all") params.set("status", status);
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/users/export?${params.toString()}`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "Unable to export customer users.");
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = "knock-customers.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to export customer users.",
      );
    }
  }

  const selectableUserIds = users
    .filter((user) => !user.deletedAt)
    .map((user) => user.id);
  const allVisibleSelected =
    selectableUserIds.length > 0 &&
    selectableUserIds.every((id) => selectedUserIds.includes(id));

  async function changeAccountState(user: CustomerUser) {
    const disabled = !user.disabledAt;
    const action = disabled ? "disable" : "reactivate";

    if (
      !window.confirm(
        `Are you sure you want to ${action} ${user.email ?? user.id}?`,
      )
    ) {
      return;
    }

    setUpdatingUserId(user.id);
    setError("");

    try {
      const response = await fetch(
        `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/users`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: user.id, disabled }),
        },
      );

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || `Unable to ${action} customer.`);
      }

      const controller = new AbortController();
      await loadUsers(controller.signal);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update customer account.",
      );
    } finally {
      setUpdatingUserId(null);
    }
  }

  function changeStatus(value: Status) {
    setStatus(value);
    setPage(1);
    setSelectedUserIds([]);
  }

  if (environments.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center dark:border-white/15">
        <h2 className="font-semibold text-zinc-900 dark:text-white">
          No accessible environments
        </h2>
        <p className={`mx-auto mt-2 max-w-md text-sm ${muted}`}>
          Customer user access is available to workspace owners and admins.
          Join a workspace or ask an owner to grant you the appropriate role.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-zinc-900 dark:text-zinc-100">
      <section className={`${surface} grid gap-4 p-4 md:grid-cols-2`}>
        <div>
          <label htmlFor="users-environment" className={label}>
            Environment
          </label>
          <select
            id="users-environment"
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
          <label htmlFor="users-search" className={label}>
            Search customers
          </label>
          <input
            id="users-search"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            maxLength={200}
            placeholder="Search email, username or name..."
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
          <div className="flex items-center gap-2">
            <label htmlFor="users-status" className="text-sm text-zinc-500">
              Status
            </label>
            <select
              id="users-status"
              value={status}
              onChange={(event) => changeStatus(event.target.value as Status)}
              className="h-9 rounded-lg border border-zinc-300 bg-white px-2 text-sm text-zinc-900 outline-none focus:border-violet-500 dark:border-white/10 dark:bg-[#151521] dark:text-white"
            >
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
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
              Customer directory
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              {pagination
                ? `${pagination.total.toLocaleString()} customer accounts`
                : "Customer accounts in the selected environment"}
            </p>
          </div>
          <span className="text-xs text-zinc-500">
            Environment scoped · Account management
          </span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void exportUsers()}
              disabled={!environmentId || loading}
              className={ghostBtn}
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => void bulkChangeAccountState(true)}
              disabled={selectedUserIds.length === 0 || updatingUserId !== null}
              className={ghostBtn}
            >
              Disable selected ({selectedUserIds.length})
            </button>
            <button
              type="button"
              onClick={() => void bulkChangeAccountState(false)}
              disabled={selectedUserIds.length === 0 || updatingUserId !== null}
              className={ghostBtn}
            >
              Reactivate selected
            </button>
          </div>
        </div>

        {loading ? (
          <div aria-busy="true" className="divide-y divide-zinc-200 dark:divide-white/10">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="flex items-center gap-3 px-5 py-5">
                <div className="size-10 animate-pulse rounded-full bg-zinc-200 dark:bg-white/10" />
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
              The customer directory could not be loaded.
            </p>
            <button
              type="button"
              onClick={() => {
                const controller = new AbortController();
                void loadUsers(controller.signal);
              }}
              className={`${ghostBtn} mt-4`}
            >
              Retry
            </button>
          </div>
        ) : users.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="font-medium text-zinc-900 dark:text-white">
              {search || status !== "all"
                ? "No customers match your filters"
                : "No customer accounts yet"}
            </h3>
            <p className={`mx-auto mt-2 max-w-sm text-sm ${muted}`}>
              {search || status !== "all"
                ? "Try another search term or status filter."
                : "Customers who register in this environment will appear here."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500 dark:border-white/10">
                  {selectedEnvironment && (selectedEnvironment.role === "OWNER" || selectedEnvironment.role === "ADMIN") && (
                    <th scope="col" className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all visible non-deleted customers"
                        checked={allVisibleSelected}
                        onChange={(event) =>
                          setSelectedUserIds((current) =>
                            event.target.checked
                              ? Array.from(new Set([...current, ...selectableUserIds]))
                              : current.filter((id) => !selectableUserIds.includes(id)),
                          )
                        }
                      />
                    </th>
                  )}
                  <th scope="col" className="px-5 py-3 font-medium">Customer</th>
                  <th scope="col" className="px-3 py-3 font-medium">Email status</th>
                  <th scope="col" className="px-3 py-3 font-medium">Account</th>
                  <th scope="col" className="px-3 py-3 font-medium">Created</th>
                  <th scope="col" className="px-5 py-3 font-medium">User ID</th>
                  {selectedEnvironment && (selectedEnvironment.role === "OWNER" || selectedEnvironment.role === "ADMIN") && (
                    <th scope="col" className="px-5 py-3 font-medium">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-white/10">
                {users.map((user) => (
                  <tr key={user.id} className="align-middle">
                  {selectedEnvironment && (selectedEnvironment.role === "OWNER" || selectedEnvironment.role === "ADMIN") && (
                    <td className="px-3 py-4">
                      <input
                        type="checkbox"
                        aria-label={`Select ${user.email ?? user.id}`}
                        checked={selectedUserIds.includes(user.id)}
                        disabled={Boolean(user.deletedAt)}
                        onChange={(event) =>
                          setSelectedUserIds((current) =>
                            event.target.checked
                              ? [...current, user.id]
                              : current.filter((id) => id !== user.id),
                          )
                        }
                      />
                    </td>
                  )}
                    <td className="px-5 py-4">
                      <div className="flex min-w-0 items-center gap-3">
                        {user.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={user.imageUrl}
                            alt=""
                            className="size-9 shrink-0 rounded-full bg-zinc-100 object-cover dark:bg-white/10"
                          />
                        ) : (
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                            {displayName(user).charAt(0).toUpperCase()}
                          </span>
                        )}
                        <div className="min-w-0">
                          <Link
                            href={`/dashboard/users/${encodeURIComponent(user.id)}?environmentId=${encodeURIComponent(environmentId)}`}
                            className="block truncate font-medium text-zinc-900 hover:underline dark:text-white"
                          >
                            {displayName(user)}
                          </Link>
                          {user.username && (
                            <p className="truncate text-xs text-zinc-500">
                              @{user.username}
                            </p>
                          )}
                          <p className="truncate text-xs text-zinc-500">
                            {user.email ?? "No email address"}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-4">
                      {user.emailVerifiedAt ? (
                        <StatusPill label="Verified" tone="green" />
                      ) : (
                        <StatusPill label="Unverified" tone="amber" />
                      )}
                    </td>
                    <td className="px-3 py-4">
                      {user.deletedAt ? (
                        <StatusPill label="Deleted" tone="gray" />
                      ) : user.disabledAt ? (
                        <StatusPill label="Disabled" tone="red" />
                      ) : (
                        <StatusPill label="Active" tone="green" />
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-4 text-zinc-600 dark:text-zinc-400">
                      {safeDate(user.createdAt)}
                    </td>
                    <td className="px-5 py-4">
                      <span
                        title={user.id}
                        className="block max-w-40 truncate font-mono text-xs text-zinc-500"
                      >
                        {user.id}
                      </span>
                    </td>
                    {selectedEnvironment && (selectedEnvironment.role === "OWNER" || selectedEnvironment.role === "ADMIN") && (
                      <td className="px-5 py-4">
                        {!user.deletedAt && (
                          <button
                            type="button"
                            disabled={updatingUserId !== null}
                            onClick={() => void changeAccountState(user)}
                            className={ghostBtn}
                          >
                            {updatingUserId === user.id
                              ? "Updating..."
                              : user.disabledAt
                                ? "Reactivate"
                                : "Disable"}
                          </button>
                        )}
                      </td>
                    )}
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
              {pagination.total.toLocaleString()} users
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!pagination.hasPreviousPage}
                onClick={() => {
                  setSelectedUserIds([]);
                  setPage((current) => Math.max(1, current - 1));
                }}
                className={ghostBtn}
              >
                Previous
              </button>
              <button
                type="button"
                disabled={!pagination.hasNextPage}
                onClick={() => {
                  setSelectedUserIds([]);
                  setPage((current) => current + 1);
                }}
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
