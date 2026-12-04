"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Check, ChevronsUpDown, Plus } from "lucide-react";

type Role = "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";

type Workspace = {
  id: string;
  name: string;
  slug: string;
  role: Role;
};

const roleLabels: Record<Role, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  DEVELOPER: "Developer",
  BILLING: "Billing",
  VIEWER: "Viewer",
};

export default function WorkspaceSwitcher({
  workspaces,
}: {
  workspaces: Workspace[];
}) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);

  const [selectedId, setSelectedId] = useState(workspaces[0]?.id ?? "");
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"list" | "create">("list");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const selectedWorkspace = workspaces.find(
    (workspace) => workspace.id === selectedId,
  );

  const canCreate = workspaces.some(
    (workspace) => workspace.role === "OWNER" || workspace.role === "ADMIN",
  );

  function closeMenu() {
    setOpen(false);
    setView("list");
    setError("");
  }

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) closeMenu();
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeMenu();
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function handleChange(workspaceId: string) {
    setSelectedId(workspaceId);
    closeMenu();
    router.push(
      `/dashboard/members?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    const trimmedName = name.trim();

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setError("Use between 2 and 80 characters.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch("/api/v1/platform/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmedName }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to create workspace.");
      }

      const workspace = result.workspace as Workspace;

      setName("");
      setSelectedId(workspace.id);
      closeMenu();

      router.push(
        `/dashboard/members?workspaceId=${encodeURIComponent(workspace.id)}`,
      );
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to create workspace.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div ref={containerRef} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => (open ? closeMenu() : setOpen(true))}
        className="flex h-10 min-w-0 items-center gap-2.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-left transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:border-white/10 dark:bg-white/3 dark:hover:bg-white/5"
      >
        <span
          aria-hidden="true"
          className="flex size-6 shrink-0 items-center justify-center rounded-md bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
        >
          {(selectedWorkspace?.name || "W").charAt(0).toUpperCase()}
        </span>

        <span className="min-w-0">
          <span className="block max-w-32 truncate text-sm font-medium text-zinc-900 sm:max-w-44 dark:text-white">
            {selectedWorkspace?.name || "Select workspace"}
          </span>
          {selectedWorkspace && (
            <span className="hidden text-[11px] leading-none text-zinc-500 sm:block">
              {roleLabels[selectedWorkspace.role]}
            </span>
          )}
        </span>

        <ChevronsUpDown className="size-4 shrink-0 text-zinc-400" aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-2 w-[min(320px,calc(100vw-32px))] overflow-hidden rounded-xl border border-zinc-200 bg-white text-zinc-900 shadow-xl dark:border-white/10 dark:bg-[#11111b] dark:text-zinc-100">
          {view === "list" ? (
            <>
              <p className="px-4 pt-3 pb-1 text-xs font-medium text-zinc-500">
                Your workspaces
              </p>

              {workspaces.length === 0 ? (
                <p className="px-4 py-4 text-sm text-zinc-600 dark:text-zinc-400">
                  You are not in a workspace yet.
                </p>
              ) : (
                <ul className="max-h-64 overflow-y-auto p-1.5">
                  {workspaces.map((workspace) => {
                    const active = workspace.id === selectedId;

                    return (
                      <li key={workspace.id}>
                        <button
                          type="button"
                          aria-current={active ? "true" : undefined}
                          onClick={() => handleChange(workspace.id)}
                          className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition hover:bg-zinc-100 focus-visible:bg-zinc-100 focus-visible:outline-none dark:hover:bg-white/5 dark:focus-visible:bg-white/5"
                        >
                          <span
                            aria-hidden="true"
                            className="flex size-8 shrink-0 items-center justify-center rounded-md bg-violet-100 text-sm font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
                          >
                            {workspace.name.charAt(0).toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {workspace.name}
                            </span>
                            <span className="block truncate text-xs text-zinc-500">
                              {roleLabels[workspace.role]}
                            </span>
                          </span>
                          {active && (
                            <Check
                              className="size-4 shrink-0 text-violet-600 dark:text-violet-400"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {canCreate && (
                <div className="border-t border-zinc-200 p-1.5 dark:border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setView("create");
                      setError("");
                    }}
                    className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 focus-visible:bg-zinc-100 focus-visible:outline-none dark:text-zinc-300 dark:hover:bg-white/5 dark:focus-visible:bg-white/5"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-md border border-dashed border-zinc-300 text-zinc-500 dark:border-white/20"
                    >
                      <Plus className="size-4" />
                    </span>
                    Create workspace
                  </button>
                </div>
              )}
            </>
          ) : (
            <form onSubmit={handleCreate} className="p-4">
              <button
                type="button"
                onClick={() => {
                  setView("list");
                  setError("");
                }}
                className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 transition hover:text-zinc-900 dark:hover:text-white"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                Back to workspaces
              </button>

              <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Create workspace
              </h3>
              <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                A workspace holds your applications and team. You will be its owner.
              </p>

              <label
                htmlFor="header-workspace-name"
                className="mt-4 mb-1.5 block text-xs font-medium text-zinc-800 dark:text-zinc-200"
              >
                Workspace name
              </label>
              <input
                id="header-workspace-name"
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="My company"
                maxLength={80}
                minLength={2}
                required
                disabled={loading}
                className="h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60 dark:border-white/10 dark:bg-black/20 dark:text-white dark:placeholder:text-zinc-600"
              />

              {error && (
                <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-300">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading || name.trim().length < 2}
                className="mt-4 flex h-10 w-full items-center justify-center rounded-lg bg-violet-600 px-3 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? "Creating..." : "Create workspace"}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}