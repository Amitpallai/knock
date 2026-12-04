import Link from "next/link";
import { getPlatformDashboardData } from "@knock/auth-server";
import { requirePlatformUser } from "@/lib/platform-auth";

export const dynamic = "force-dynamic";

type View = "list" | "card";

function envDot(name: string) {
  const n = name.toLowerCase();
  if (n.includes("prod")) return "bg-emerald-500";
  if (n.includes("stag")) return "bg-amber-500";
  return "bg-sky-500";
}

const primaryBtn =
  "inline-flex h-10 items-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500";

const manageBtn =
  "inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-800 transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5";

const chip =
  "inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-700 dark:border-white/10 dark:bg-transparent dark:text-zinc-300";

function ViewToggle({ view, query }: { view: View; query: string }) {
  const base =
    "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500";
  const on =
    "bg-white text-zinc-900 shadow-sm dark:bg-white/10 dark:text-white dark:shadow-none";
  const off =
    "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white";

  return (
    <nav
      aria-label="Change layout"
      className="inline-flex rounded-lg border border-zinc-200 bg-zinc-100 p-0.5 dark:border-white/10 dark:bg-white/3"
    >
      <Link
        href={`/dashboard/applications?view=list${query ? `&q=${encodeURIComponent(query)}` : ""}`}
        aria-current={view === "list" ? "page" : undefined}
        className={`${base} ${view === "list" ? on : off}`}
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M3 5h14M3 10h14M3 15h14" />
        </svg>
        List
      </Link>
      <Link
        href={`/dashboard/applications?view=card${query ? `&q=${encodeURIComponent(query)}` : ""}`}
        aria-current={view === "card" ? "page" : undefined}
        className={`${base} ${view === "card" ? on : off}`}
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          <rect x="3" y="3" width="6" height="6" rx="1" />
          <rect x="11" y="3" width="6" height="6" rx="1" />
          <rect x="3" y="11" width="6" height="6" rx="1" />
          <rect x="11" y="11" width="6" height="6" rx="1" />
        </svg>
        Cards
      </Link>
    </nav>
  );
}

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams?: Promise<{ view?: string; q?: string }>;
}) {
  const user = await requirePlatformUser();
  const data = await getPlatformDashboardData(user.id);
  const params = (await searchParams) ?? {};
  const view: View = params.view === "card" ? "card" : "list";
  const query = (params.q ?? "").trim().slice(0, 200);

  const allApplications = data.workspaces.flatMap((workspace) =>
    workspace.applications.map((application) => ({
      ...application,
      workspaceName: workspace.name,
      workspaceSlug: workspace.slug,
    })),
  );

  const normalizedQuery = query.toLowerCase();

  const applications = normalizedQuery
    ? allApplications.filter((application) =>
        [
          application.name,
          application.slug,
          application.workspaceName,
          application.workspaceSlug,
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery),
      )
    : allApplications;

  const showWorkspace = data.workspaces.length > 1;

  return (
    <main className="min-h-screen p-6 text-zinc-900 md:p-9 dark:text-zinc-100">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              Applications
            </h1>
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
              {applications.length === 0
                ? "Create an application to start adding sign-in to your product."
                : `${applications.length} ${applications.length === 1 ? "application" : "applications"} across ${data.workspaces.length} ${data.workspaces.length === 1 ? "workspace" : "workspaces"}.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {applications.length > 0 && <ViewToggle view={view} query={query} />}
            <Link href="/dashboard/applications/new" className={primaryBtn}>
              Create application
            </Link>
          </div>
        </header>

        {allApplications.length > 0 && (
          <form
            method="GET"
            action="/dashboard/applications"
            className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center"
          >
            <input type="hidden" name="view" value={view} />
            <div className="relative w-full max-w-md">
              <input
                type="search"
                name="q"
                defaultValue={query}
                maxLength={200}
                placeholder="Search applications, slugs or workspaces..."
                aria-label="Search applications"
                className="h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 dark:border-white/10 dark:bg-[#151521] dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="h-10 rounded-lg border border-zinc-300 px-4 text-sm font-medium text-zinc-800 hover:bg-zinc-100 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5"
            >
              Search
            </button>
            {query && (
              <Link
                href={`/dashboard/applications?view=${view}`}
                className="text-sm text-zinc-600 hover:text-violet-600 dark:text-zinc-400"
              >
                Clear search
              </Link>
            )}
            <span className="text-sm text-zinc-500 sm:ml-auto">
              {applications.length} of {allApplications.length} applications
            </span>
          </form>
        )}

        {applications.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-300 p-12 text-center dark:border-white/15">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">
              {allApplications.length === 0 ? "No applications yet" : "No applications found"}
            </h2>
            <p className="mx-auto mt-2 max-w-sm text-sm text-zinc-600 dark:text-zinc-400">
              {allApplications.length === 0 ? "Each application gets its own development, staging and production environments." : `No applications match "${query}". Try another search.`}
            </p>
            <Link href="/dashboard/applications/new" className={`${primaryBtn} mt-6`}>
              Create your first application
            </Link>
          </div>
        ) : view === "list" ? (
          <ul className="divide-y divide-zinc-200 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:divide-white/10 dark:border-white/10 dark:bg-white/3 dark:shadow-none">
            {applications.map((application) => (
              <li
                key={application.id}
                className="flex flex-col gap-4 p-5 transition hover:bg-zinc-50 md:flex-row md:items-center md:gap-6 dark:hover:bg-white/3"
              >
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  <div
                    aria-hidden="true"
                    className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-base font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
                  >
                    {application.name.charAt(0).toUpperCase()}
                  </div>

                  <div className="min-w-0">
                    <h2 className="truncate text-base font-semibold text-zinc-900 dark:text-white">
                      <Link
                        href={`/dashboard/applications/${application.id}`}
                        className="hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {application.name}
                      </Link>
                    </h2>
                    <p className="truncate text-sm text-zinc-500">
                      {application.slug}
                      {showWorkspace && (
                        <span className="text-zinc-400 dark:text-zinc-600">
                          {" "}
                          in {application.workspaceName}
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 md:max-w-xs md:justify-end">
                  {application.environments.length === 0 ? (
                    <span className="text-xs text-zinc-500">No environments</span>
                  ) : (
                    application.environments.map((environment) => (
                      <span key={environment.id} className={chip}>
                        <span aria-hidden="true" className={`size-1.5 rounded-full ${envDot(environment.name)}`} />
                        {environment.name}
                      </span>
                    ))
                  )}
                </div>

                <Link href={`/dashboard/applications/${application.id}`} className={manageBtn}>
                  Manage
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {applications.map((application) => (
              <article
                key={application.id}
                className="flex flex-col rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm transition hover:border-violet-300 dark:border-white/10 dark:bg-white/3 dark:shadow-none dark:hover:border-violet-500/40"
              >
                <div className="flex items-center gap-3">
                  <div
                    aria-hidden="true"
                    className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-base font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
                  >
                    {application.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-semibold text-zinc-900 dark:text-white">
                      <Link
                        href={`/dashboard/applications/${application.id}`}
                        className="hover:underline focus-visible:underline focus-visible:outline-none"
                      >
                        {application.name}
                      </Link>
                    </h2>
                    <p className="truncate text-sm text-zinc-500">{application.slug}</p>
                  </div>
                </div>

                <dl className="mt-5 space-y-4 border-t border-zinc-200 pt-4 dark:border-white/10">
                  <div>
                    <dt className="text-xs text-zinc-500">Workspace</dt>
                    <dd className="mt-1 text-sm text-zinc-800 dark:text-zinc-200">
                      {application.workspaceName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-zinc-500">Environments</dt>
                    <dd className="mt-2 flex flex-wrap gap-2">
                      {application.environments.length === 0 ? (
                        <span className="text-xs text-zinc-500">None yet</span>
                      ) : (
                        application.environments.map((environment) => (
                          <span key={environment.id} className={chip}>
                            <span aria-hidden="true" className={`size-1.5 rounded-full ${envDot(environment.name)}`} />
                            {environment.name}
                          </span>
                        ))
                      )}
                    </dd>
                  </div>
                </dl>

                <div className="mt-auto pt-5">
                  <Link
                    href={`/dashboard/applications/${application.id}`}
                    className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500"
                  >
                    Manage application
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
