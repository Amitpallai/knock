"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

type Role = "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";

type Workspace = {
  id: string;
  name: string;
  slug: string;
  role: Role;
  deletionScheduledAt: string | null;
  applicationCount: number;
  environmentCount: number;
  applications: {
    id: string;
    name: string;
    slug: string;
    environmentCount: number;
  }[];
};

type Props = {
  workspaces: Workspace[];
};

const surface =
  "rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none";

const muted = "text-zinc-600 dark:text-zinc-400";

const field =
  "h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 dark:border-white/10 dark:bg-[#151521] dark:text-white dark:placeholder:text-zinc-600";

const roleLabels: Record<Role, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  DEVELOPER: "Developer",
  BILLING: "Billing",
  VIEWER: "Viewer",
};

function plural(value: number, singular: string) {
  return `${value} ${value === 1 ? singular : `${singular}s`}`;
}

export default function WorkspacesManager({ workspaces }: Props) {
  const router = useRouter();

  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [renameLoading, setRenameLoading] = useState(false);
  const [renameError, setRenameError] = useState("");
  const [deletionWorkspaceId, setDeletionWorkspaceId] = useState<string | null>(null);
  const [confirmationSlug, setConfirmationSlug] = useState("");
  const [deletionLoading, setDeletionLoading] = useState(false);
  const [deletionError, setDeletionError] = useState("");

  async function createNewWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setLoading(true);

    try {
      const response = await fetch("/api/v1/platform/workspaces", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to create workspace.");
      }

      setName("");
      setNotice(`Workspace "${result.workspace.name}" was created successfully.`);
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to create workspace.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function renameExistingWorkspace(
    event: FormEvent<HTMLFormElement>,
    workspaceId: string,
  ) {
    event.preventDefault();
    setRenameError("");

    const trimmedName = editName.trim();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setRenameError("Workspace name must contain 2–80 characters.");
      return;
    }

    setRenameLoading(true);

    try {
      const response = await fetch(
        `/api/v1/platform/workspaces/${encodeURIComponent(workspaceId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: trimmedName }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to rename workspace.");
      }

      setEditingWorkspaceId(null);
      setEditName("");
      setNotice(`Workspace "${result.workspace.name}" was renamed successfully.`);
      router.refresh();
    } catch (caught) {
      setRenameError(
        caught instanceof Error
          ? caught.message
          : "Unable to rename workspace.",
      );
    } finally {
      setRenameLoading(false);
    }
  }

  async function scheduleDeletion(
    event: FormEvent<HTMLFormElement>,
    workspace: Workspace,
  ) {
    event.preventDefault();
    setDeletionError("");
    setDeletionLoading(true);
    try {
      const response = await fetch(
        `/api/v1/platform/workspaces/${encodeURIComponent(workspace.id)}/deletion`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmationSlug }),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to schedule deletion.");
      setDeletionWorkspaceId(null);
      setConfirmationSlug("");
      setNotice(`Workspace deletion scheduled for ${new Date(result.schedule.deletionScheduledAt).toLocaleDateString()}.`);
      router.refresh();
    } catch (caught) {
      setDeletionError(caught instanceof Error ? caught.message : "Unable to schedule deletion.");
    } finally {
      setDeletionLoading(false);
    }
  }

  async function cancelDeletion(workspace: Workspace) {
    setDeletionError("");
    setDeletionLoading(true);
    try {
      const response = await fetch(
        `/api/v1/platform/workspaces/${encodeURIComponent(workspace.id)}/deletion`,
        { method: "DELETE" },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to cancel deletion.");
      setNotice(`Scheduled deletion for "${workspace.name}" was canceled.`);
      router.refresh();
    } catch (caught) {
      setDeletionError(caught instanceof Error ? caught.message : "Unable to cancel deletion.");
    } finally {
      setDeletionLoading(false);
    }
  }

  const totalApplications = workspaces.reduce(
    (total, workspace) => total + workspace.applicationCount,
    0,
  );

  const totalEnvironments = workspaces.reduce(
    (total, workspace) => total + workspace.environmentCount,
    0,
  );

  return (
    <div className="space-y-8">
      {/* Workspace summary */}
      <section className={`${surface} grid grid-cols-1 divide-y divide-zinc-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-white/10`}>
        <div className="p-5">
          <p className={`text-sm ${muted}`}>Workspaces</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">
            {workspaces.length}
          </p>
          <p className="mt-1 text-xs text-zinc-500">You belong to</p>
        </div>
        <div className="p-5">
          <p className={`text-sm ${muted}`}>Applications</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">
            {totalApplications}
          </p>
          <p className="mt-1 text-xs text-zinc-500">Across your workspaces</p>
        </div>
        <div className="p-5">
          <p className={`text-sm ${muted}`}>Environments</p>
          <p className="mt-2 text-3xl font-semibold tabular-nums">
            {totalEnvironments}
          </p>
          <p className="mt-1 text-xs text-zinc-500">Development, staging and production</p>
        </div>
      </section>

      {/* Create workspace */}
      <section className={`${surface} p-5 sm:p-6`}>
        <div>
          <h2 className="text-lg font-semibold">Create a workspace</h2>
          <p className={`mt-1 text-sm ${muted}`}>
            Create a separate space for a team, company or project.
            You will automatically become its owner.
          </p>
        </div>

        {(error || notice) && (
          <div
            role={error ? "alert" : "status"}
            className={`mt-4 rounded-lg border px-4 py-3 text-sm ${
              error
                ? "border-red-200 bg-red-50 text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"
                : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300"
            }`}
          >
            {error || notice}
          </div>
        )}

        <form
          onSubmit={createNewWorkspace}
          className="mt-5 flex flex-col gap-3 sm:flex-row"
        >
          <div className="min-w-0 flex-1">
            <label htmlFor="workspace-name" className="sr-only">
              Workspace name
            </label>
            <input
              id="workspace-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Acme Corporation"
              minLength={2}
              maxLength={80}
              required
              disabled={loading}
              className={field}
            />
          </div>

          <button
            type="submit"
            disabled={loading || name.trim().length < 2}
            className="inline-flex h-11 shrink-0 items-center justify-center rounded-lg bg-violet-600 px-5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Creating..." : "Create workspace"}
          </button>
        </form>
        <p className="mt-2 text-xs text-zinc-500">
          Workspace names must contain 2–80 characters. A unique URL slug
          is generated automatically.
        </p>
      </section>

      {/* Workspace directory */}
      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">
            Your workspaces
          </h2>
          <p className={`mt-1 text-sm ${muted}`}>
            Workspaces where your platform account has membership.
          </p>
        </div>

        {workspaces.length === 0 ? (
          <div className={`${surface} border-dashed p-10 text-center`}>
            <h3 className="font-semibold">No workspaces yet</h3>
            <p className={`mx-auto mt-2 max-w-md text-sm ${muted}`}>
              Create your first workspace above, or accept an invitation
              from another workspace owner.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {workspaces.map((workspace) => (
              <article key={workspace.id} className={`${surface} overflow-hidden`}>
                <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-lg font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                      {workspace.name.charAt(0).toUpperCase()}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate font-semibold">
                          {workspace.name}
                        </h3>
                        <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-700 dark:border-violet-500/20 dark:bg-violet-500/10 dark:text-violet-300">
                          {roleLabels[workspace.role]}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm text-zinc-500">
                        {workspace.slug}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {workspace.role === "OWNER" && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenameError("");
                          setEditingWorkspaceId(
                            editingWorkspaceId === workspace.id ? null : workspace.id,
                          );
                          setEditName(workspace.name);
                        }}
                        className="inline-flex h-9 items-center justify-center rounded-lg border border-violet-300 px-3 text-sm font-medium text-violet-700 transition hover:bg-violet-50 dark:border-violet-500/30 dark:text-violet-300 dark:hover:bg-violet-500/10"
                      >
                        {editingWorkspaceId === workspace.id ? "Close editor" : "Edit"}
                      </button>
                    )}

                    <Link
                    href={`/dashboard/members?workspaceId=${encodeURIComponent(workspace.id)}`}
                    className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5"
                  >
                    Manage members
                    </Link>
                  </div>
                </div>

                {editingWorkspaceId === workspace.id && workspace.role === "OWNER" && (
                  <form
                    onSubmit={(event) => renameExistingWorkspace(event, workspace.id)}
                    className="border-t border-zinc-200 bg-violet-50/50 p-5 dark:border-white/10 dark:bg-violet-500/5"
                  >
                    <label
                      htmlFor={`rename-workspace-${workspace.id}`}
                      className="block text-sm font-medium"
                    >
                      New workspace name
                    </label>

                    <div className="mt-2 flex flex-col gap-3 sm:flex-row">
                      <input
                        id={`rename-workspace-${workspace.id}`}
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                        minLength={2}
                        maxLength={80}
                        required
                        disabled={renameLoading}
                        className={field}
                        autoFocus
                      />

                      <button
                        type="submit"
                        disabled={renameLoading || editName.trim().length < 2}
                        className="inline-flex h-11 shrink-0 items-center justify-center rounded-lg bg-violet-600 px-5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {renameLoading ? "Saving..." : "Save name"}
                      </button>

                      <button
                        type="button"
                        disabled={renameLoading}
                        onClick={() => {
                          setEditingWorkspaceId(null);
                          setEditName("");
                          setRenameError("");
                        }}
                        className="inline-flex h-11 shrink-0 items-center justify-center rounded-lg border border-zinc-300 px-4 text-sm font-medium transition hover:bg-zinc-100 disabled:opacity-50 dark:border-white/10 dark:hover:bg-white/5"
                      >
                        Cancel
                      </button>
                    </div>

                    {renameError && (
                      <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
                        {renameError}
                      </p>
                    )}

                    <p className="mt-2 text-xs text-zinc-500">
                      The workspace URL slug will remain unchanged.
                    </p>
                  </form>
                )}

                {workspace.role === "OWNER" ? (
                  <section className="border-t border-zinc-200 p-5 dark:border-white/10">
                    {workspace.deletionScheduledAt ? (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                        <p className="text-sm text-amber-700 dark:text-amber-300">
                          Deletion scheduled for {new Date(workspace.deletionScheduledAt).toLocaleString()}.
                          Workspace data remains available during the 30-day recovery period.
                        </p>
                        <button
                          type="button"
                          disabled={deletionLoading}
                          onClick={() => void cancelDeletion(workspace)}
                          className="h-10 shrink-0 rounded-lg border border-zinc-300 px-4 text-sm font-medium dark:border-white/10"
                        >
                          Cancel deletion
                        </button>
                      </div>
                    ) : deletionWorkspaceId === workspace.id ? (
                      <form
                        onSubmit={(event) => void scheduleDeletion(event, workspace)}
                        className="space-y-3"
                      >
                        <div>
                          <p className="text-sm font-semibold text-red-700 dark:text-red-300">
                            Schedule workspace deletion
                          </p>
                          <p className={`mt-1 text-xs ${muted}`}>
                            Data is retained for 30 days and then permanently removed.
                            Type <code>{workspace.slug}</code> to confirm. You can cancel any time before then.
                          </p>
                        </div>
                        <div className="flex flex-col gap-3 sm:flex-row">
                          <input
                            className={field}
                            value={confirmationSlug}
                            onChange={(event) => setConfirmationSlug(event.target.value)}
                            aria-label="Type workspace slug to confirm deletion"
                            placeholder={workspace.slug}
                            required
                          />
                          <button
                            type="submit"
                            disabled={deletionLoading || confirmationSlug.trim() !== workspace.slug}
                            className="h-11 shrink-0 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
                          >
                            {deletionLoading ? "Scheduling…" : "Schedule deletion"}
                          </button>
                          <button
                            type="button"
                            disabled={deletionLoading}
                            onClick={() => {
                              setDeletionWorkspaceId(null);
                              setConfirmationSlug("");
                              setDeletionError("");
                            }}
                            className="h-11 shrink-0 rounded-lg border border-zinc-300 px-4 text-sm dark:border-white/10"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDeletionWorkspaceId(workspace.id);
                          setConfirmationSlug("");
                          setDeletionError("");
                        }}
                        className="text-sm font-medium text-red-600 hover:text-red-500 dark:text-red-400"
                      >
                        Schedule workspace deletion
                      </button>
                    )}
                    {deletionError ? <p role="alert" className="mt-2 text-sm text-red-600">{deletionError}</p> : null}
                  </section>
                ) : null}

                <div className="grid grid-cols-2 gap-4 border-t border-zinc-200 bg-zinc-50/60 px-5 py-4 sm:grid-cols-3 dark:border-white/10 dark:bg-black/10">
                  <div>
                    <p className="text-xs text-zinc-500">Applications</p>
                    <p className="mt-1 text-sm font-semibold">
                      {workspace.applicationCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-zinc-500">Environments</p>
                    <p className="mt-1 text-sm font-semibold">
                      {workspace.environmentCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-zinc-500">Your access</p>
                    <p className="mt-1 text-sm font-semibold">
                      {roleLabels[workspace.role]}
                    </p>
                  </div>
                </div>

                {workspace.applications.length > 0 && (
                  <div className="space-y-3 p-5">
                    <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                      Applications
                    </p>
                    <ul className="divide-y divide-zinc-200 dark:divide-white/10">
                      {workspace.applications.map((application) => (
                        <li
                          key={application.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {application.name}
                            </p>
                            <p className="truncate text-xs text-zinc-500">
                              {application.slug}
                            </p>
                          </div>
                          <span className="text-xs text-zinc-500">
                            {plural(application.environmentCount, "environment")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {workspace.applications.length === 0 && (
                  <p className={`px-5 py-4 text-sm ${muted}`}>
                    No applications have been created in this workspace yet.
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
