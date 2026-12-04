"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowUpRight, Layers3, Plus, Search } from "lucide-react";

type Application = {
  id: string;
  name: string;
  slug: string;
  workspaceName: string;
  workspaceSlug: string;
  environments: {
    id: string;
    name: string;
  }[];
};

export default function ApplicationsList({
  applications,
}: {
  applications: Application[];
}) {
  const [query, setQuery] = useState("");

  const filteredApplications = useMemo(() => {
    const search = query.trim().toLowerCase();

    if (!search) return applications;

    return applications.filter((application) =>
      [
        application.name,
        application.slug,
        application.workspaceName,
        application.workspaceSlug,
      ]
        .join(" ")
        .toLowerCase()
        .includes(search),
    );
  }, [applications, query]);

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground sm:px-6 lg:px-10">
      <div className="mx-auto max-w-7xl">
        {/* Heading */}
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>


            <h1 className="text-3xl font-semibold tracking-tight">
              Applications
            </h1>

            <p className="mt-2 max-w-xl text-sm text-muted-foreground">
              Manage your applications, environments, and authentication
              configuration.
            </p>
          </div>

          <Link
            href="/dashboard/applications/new"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-medium text-white shadow-sm transition hover:bg-violet-500"
          >
            <Plus className="size-4" />
            Create application
          </Link>
        </div>

        {/* Search and count */}
        <div className="mb-4 mt-9 flex flex-wrap items-center gap-4">
          <div className="relative w-full max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />

            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name, slug or workspace..."
              className="h-10 w-full rounded-lg border border-input bg-card pl-9 pr-3 text-sm outline-none transition placeholder:text-muted-foreground focus:border-violet-500 focus:ring-2 focus:ring-violet-500/15"
            />
          </div>

          <span className="ml-auto text-sm text-muted-foreground">
            {filteredApplications.length} application
            {filteredApplications.length === 1 ? "" : "s"}
          </span>
        </div>

        {/* Applications table */}
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          {filteredApplications.length > 0 ? (
            <>
              <div className="hidden grid-cols-[minmax(190px,1.3fr)_minmax(150px,1fr)_minmax(200px,1.4fr)_100px_110px] items-center gap-4 border-b border-border bg-muted/40 px-5 py-3 text-xs font-medium text-muted-foreground lg:grid">
                <span>APPLICATION</span>
                <span>WORKSPACE</span>
                <span>ENVIRONMENTS</span>
                <span>STATUS</span>
                <span className="text-right">ACTION</span>
              </div>

              {filteredApplications.map((application) => (
                <div
                  key={application.id}
                  className="grid gap-4 border-b border-border px-5 py-5 transition last:border-b-0 hover:bg-muted/20 lg:grid-cols-[minmax(190px,1.3fr)_minmax(150px,1fr)_minmax(200px,1.4fr)_100px_110px] lg:items-center"
                >
                  {/* Application */}
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-violet-500/20 bg-violet-500/10 text-violet-500">
                      <span className="text-base font-semibold">
                        {application.name.charAt(0).toUpperCase()}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">
                        {application.name}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {application.slug}
                      </p>
                    </div>
                  </div>

                  {/* Workspace */}
                  <div>
                    <p className="mb-1 text-[11px] text-muted-foreground lg:hidden">
                      WORKSPACE
                    </p>
                    <p className="text-sm font-medium">
                      {application.workspaceName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {application.workspaceSlug}
                    </p>
                  </div>

                  {/* Environments */}
                  <div>
                    <p className="mb-2 text-[11px] text-muted-foreground lg:hidden">
                      ENVIRONMENTS
                    </p>

                    <div className="flex flex-wrap gap-2">
                      {application.environments.length > 0 ? (
                        application.environments.map((environment) => (
                          <span
                            key={environment.id}
                            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground"
                          >
                            <span className="size-1.5 rounded-full bg-emerald-500" />
                            {environment.name}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          No environments
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Status */}
                  <div className="flex items-center gap-2">
                    <span className="size-1.5 rounded-full bg-emerald-500" />
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      Active
                    </span>
                  </div>

                  {/* Manage */}
                  <div className="flex lg:justify-end">
                    <Link
                      href={`/dashboard/applications/${application.id}`}
                      className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-xs font-medium transition hover:border-violet-500/50 hover:bg-violet-500/5"
                    >
                      Manage
                      <ArrowUpRight className="size-3.5" />
                    </Link>
                  </div>
                </div>
              ))}
            </>
          ) : (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <div className="mb-4 grid size-12 place-items-center rounded-xl border border-border bg-muted/40">
                <Layers3 className="size-5 text-muted-foreground" />
              </div>

              <h2 className="text-base font-semibold">
                {query ? "No applications found" : "No applications yet"}
              </h2>

              <p className="mt-2 max-w-sm text-sm text-muted-foreground">
                {query
                  ? `No applications match "${query}". Try another search.`
                  : "Create your first application to start configuring authentication."}
              </p>

              {!query && (
                <Link
                  href="/dashboard/applications/new"
                  className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-500"
                >
                  <Plus className="size-4" />
                  Create application
                </Link>
              )}
            </div>
          )}

          {/* Bottom action */}
          {filteredApplications.length > 0 && (
            <Link
              href="/dashboard/applications/new"
              className="flex items-center justify-center gap-2 border-t border-border px-4 py-4 text-sm text-muted-foreground transition hover:bg-violet-500/5 hover:text-foreground"
            >
              <Plus className="size-4" />
              New application
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
