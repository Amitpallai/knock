import Link from "next/link";
import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";

const numberFormatter = new Intl.NumberFormat("en-US");

function canManageMembers(role: string) {
  return role === "OWNER" || role === "ADMIN";
}

function canManageDeveloperTools(role: string) {
  return role === "OWNER" || role === "ADMIN" || role === "DEVELOPER";
}

function environmentCategory(type: string) {
  const value = type.toLowerCase();

  if (value.includes("prod")) return "production";
  if (value.includes("stag")) return "staging";
  if (value.includes("dev")) return "development";

  return "other";
}

const environmentStyles = {
  development: {
    label: "Development",
    dot: "bg-sky-500",
    bar: "bg-sky-500",
  },
  staging: {
    label: "Staging",
    dot: "bg-amber-500",
    bar: "bg-amber-500",
  },
  production: {
    label: "Production",
    dot: "bg-emerald-500",
    bar: "bg-emerald-500",
  },
  other: {
    label: "Other",
    dot: "bg-zinc-400",
    bar: "bg-zinc-400",
  },
} as const;

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: number;
  hint: string;
}) {
  return (
    <div className="lg:px-6 lg:first:pl-0 lg:last:pr-0">
      <dt className="text-sm text-zinc-600 dark:text-zinc-400">{label}</dt>
      <dd className="mt-2 text-3xl font-semibold tabular-nums tracking-tight text-zinc-900 dark:text-white">
        {numberFormatter.format(value)}
      </dd>
      <p className="mt-1 text-xs text-zinc-500">{hint}</p>
    </div>
  );
}

function QuickAction({
  title,
  description,
  href,
}: {
  title: string;
  description: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="group rounded-xl border border-zinc-200 bg-white p-4 transition hover:border-violet-300 hover:bg-violet-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:border-white/10 dark:bg-white/3 dark:hover:border-violet-400/40 dark:hover:bg-violet-400/5"
    >
      <span className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-zinc-900 dark:text-white">
          {title}
        </span>
        <span
          aria-hidden="true"
          className="text-zinc-400 transition-transform group-hover:translate-x-1"
        >
          →
        </span>
      </span>
      <span className="mt-1 block text-xs leading-relaxed text-zinc-500">
        {description}
      </span>
    </Link>
  );
}

export default async function DashboardPage() {
  const user = await requirePlatformUser();
  const data = await getPlatformDashboardData(user.id);

  const roleList = data.workspaces.map((workspace) => String(workspace.role));
  const canManageWorkspaceMembers = roleList.some(canManageMembers);
  const canManageDeveloperFeatures = roleList.some(canManageDeveloperTools);

  const environmentCounts = {
    development: 0,
    staging: 0,
    production: 0,
    other: 0,
  };

  for (const workspace of data.workspaces) {
    for (const application of workspace.applications) {
      for (const environment of application.environments) {
        environmentCounts[environmentCategory(environment.type)] += 1;
      }
    }
  }

  const environmentRows = Object.entries(environmentCounts).map(
    ([key, count]) => ({
      key: key as keyof typeof environmentStyles,
      count,
      ...environmentStyles[key as keyof typeof environmentStyles],
    }),
  );

  const totalEnvironments = data.totals.environments;

  return (
    <main className="min-h-screen p-6 text-zinc-900 md:p-9 dark:text-zinc-100">
      <div className="mx-auto max-w-6xl space-y-10">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm font-medium text-violet-600 dark:text-violet-400">
              Knock dashboard
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              Welcome back, {user.name || user.email}
            </h1>
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
              {data.totals.activeSessions > 0
                ? `${numberFormatter.format(data.totals.activeSessions)} active sessions across your applications right now.`
                : "No active sessions across your applications right now."}
            </p>
          </div>

          <Link
            href="/dashboard/applications/new"
            className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500"
          >
            Create application
          </Link>
        </header>

        <section
          aria-label="Platform overview"
          className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none"
        >
          <div className="mb-5">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-white">
              Platform overview
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              Current totals across workspaces you belong to.
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-5 lg:gap-x-0 lg:divide-x lg:divide-zinc-200 lg:dark:divide-white/10">
            <Stat
              label="Workspaces"
              value={data.totals.workspaces}
              hint="You belong to"
            />
            <Stat
              label="Applications"
              value={data.totals.applications}
              hint="Registered"
            />
            <Stat
              label="Environments"
              value={data.totals.environments}
              hint="Across applications"
            />
            <Stat
              label="End users"
              value={data.totals.users}
              hint="Not disabled"
            />
            <Stat
              label="Active sessions"
              value={data.totals.activeSessions}
              hint="Not revoked or expired"
            />
          </dl>
        </section>

        <section aria-labelledby="quick-actions-heading">
          <div className="mb-4">
            <h2
              id="quick-actions-heading"
              className="text-lg font-semibold text-zinc-900 dark:text-white"
            >
              Quick actions
            </h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Jump directly to the tools you use to manage Knock.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <QuickAction
              title="Applications"
              description="Create and configure your applications."
              href="/dashboard/applications"
            />
            <QuickAction
              title="Workspace management"
              description="View workspaces and manage workspace setup."
              href="/dashboard/workspaces"
            />
            {canManageWorkspaceMembers && (
              <QuickAction
                title="Workspace members"
                description="Invite teammates and manage their roles."
                href="/dashboard/members"
              />
            )}
            {canManageWorkspaceMembers && (
              <QuickAction
                title="Customer users"
                description="Browse users registered in your environments."
                href="/dashboard/users"
              />
            )}
            {canManageWorkspaceMembers && (
              <QuickAction
                title="Customer organizations"
                description="View organizations created by your customers."
                href="/dashboard/organizations"
              />
            )}
            {canManageDeveloperFeatures && (
              <QuickAction
                title="Webhooks"
                description="Configure webhook endpoints for your environments."
                href="/dashboard/webhooks"
              />
            )}
            {canManageDeveloperFeatures && (
              <QuickAction
                title="Developer tools"
                description="Access SDKs, API keys, and integration tools."
                href="/dashboard/developer-tools"
              />
            )}
            <QuickAction
              title="Authentication & security"
              description="Review authentication and security capabilities."
              href="/dashboard/authentication"
            />
          </div>
        </section>

        <section
          aria-labelledby="environment-distribution-heading"
          className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none"
        >
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2
                id="environment-distribution-heading"
                className="text-lg font-semibold text-zinc-900 dark:text-white"
              >
                Environment distribution
              </h2>
              <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
                Environment counts across your applications.
              </p>
            </div>
            <p className="text-sm font-medium tabular-nums text-zinc-700 dark:text-zinc-300">
              {numberFormatter.format(totalEnvironments)} total
            </p>
          </div>

          {totalEnvironments === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-zinc-300 px-4 py-8 text-center dark:border-white/15">
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                No environments yet
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Create an application to get its default environments.
              </p>
            </div>
          ) : (
            <div className="mt-6 space-y-5">
              {environmentRows.map((environment) => {
                const percentage =
                  (environment.count / totalEnvironments) * 100;

                return (
                  <div key={environment.key}>
                    <div className="mb-2 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`size-2 rounded-full ${environment.dot}`}
                        />
                        <span className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                          {environment.label}
                        </span>
                      </div>
                      <span className="text-sm tabular-nums text-zinc-600 dark:text-zinc-400">
                        {numberFormatter.format(environment.count)}
                        <span className="ml-2 text-xs text-zinc-500">
                          {percentage.toFixed(0)}%
                        </span>
                      </span>
                    </div>
                    <div
                      className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10"
                      role="progressbar"
                      aria-label={`${environment.label} environments`}
                      aria-valuenow={environment.count}
                      aria-valuemin={0}
                      aria-valuemax={totalEnvironments}
                    >
                      <div
                        className={`h-full rounded-full ${environment.bar}`}
                        style={{ width: `${percentage}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section aria-labelledby="workspaces-heading">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2
                id="workspaces-heading"
                className="text-lg font-semibold text-zinc-900 dark:text-white"
              >
                Your workspaces
              </h2>
              <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
                Explore your applications and their environments.
              </p>
            </div>
            <Link
              href="/dashboard/workspaces"
              className="text-sm font-medium text-violet-700 hover:text-violet-900 dark:text-violet-400 dark:hover:text-violet-300"
            >
              Manage workspaces →
            </Link>
          </div>

          {data.workspaces.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center dark:border-white/15">
              <h3 className="font-medium text-zinc-900 dark:text-white">
                You are not in a workspace yet
              </h3>
              <p className="mx-auto mt-2 max-w-sm text-sm text-zinc-600 dark:text-zinc-400">
                Create a workspace, or ask an owner to invite you, to start
                managing applications.
              </p>
              <Link
                href="/dashboard/workspaces"
                className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white transition hover:bg-violet-500"
              >
                Go to workspace management
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {data.workspaces.map((workspace) => {
                const environments = workspace.applications.flatMap(
                  (application) => application.environments,
                );

                return (
                  <article
                    key={workspace.id}
                    className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none"
                  >
                    <div className="flex flex-col gap-3 border-b border-zinc-200 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-white/10">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-base font-semibold text-zinc-900 dark:text-white">
                            {workspace.name}
                          </h3>
                          <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-medium text-violet-700 dark:border-violet-500/20 dark:bg-violet-500/10 dark:text-violet-300">
                            {workspace.role}
                          </span>
                        </div>
                        <p className="mt-1 truncate font-mono text-xs text-zinc-500">
                          {workspace.slug}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-4 text-sm text-zinc-600 dark:text-zinc-400">
                        <span>
                          <strong className="text-zinc-900 dark:text-white">
                            {workspace.applications.length}
                          </strong>{" "}
                          {workspace.applications.length === 1
                            ? "application"
                            : "applications"}
                        </span>
                        <span>
                          <strong className="text-zinc-900 dark:text-white">
                            {environments.length}
                          </strong>{" "}
                          {environments.length === 1
                            ? "environment"
                            : "environments"}
                        </span>
                      </div>
                    </div>

                    <div className="p-5">
                      {workspace.applications.length === 0 ? (
                        <p className="text-sm text-zinc-500">
                          This workspace has no applications yet.
                        </p>
                      ) : (
                        <ul className="divide-y divide-zinc-200 dark:divide-white/10">
                          {workspace.applications.map((application) => (
                            <li
                              key={application.id}
                              className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="min-w-0">
                                <Link
                                  href={`/dashboard/applications/${encodeURIComponent(application.id)}`}
                                  className="truncate text-sm font-semibold text-violet-700 hover:text-violet-900 dark:text-violet-400 dark:hover:text-violet-300"
                                >
                                  {application.name}
                                </Link>
                                <p className="mt-1 truncate font-mono text-xs text-zinc-500">
                                  {application.slug}
                                </p>
                              </div>

                              <div className="flex flex-wrap gap-2">
                                {application.environments.map((environment) => {
                                  const category = environmentCategory(
                                    environment.type,
                                  );
                                  const style = environmentStyles[category];

                                  return (
                                    <span
                                      key={environment.id}
                                      className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs text-zinc-700 dark:border-white/10 dark:bg-white/5 dark:text-zinc-300"
                                    >
                                      <span
                                        aria-hidden="true"
                                        className={`size-1.5 rounded-full ${style.dot}`}
                                      />
                                      {environment.name}
                                    </span>
                                  );
                                })}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}

                      {canManageMembers(String(workspace.role)) && (
                        <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-white/10">
                          <Link
                            href={`/dashboard/members?workspaceId=${encodeURIComponent(workspace.id)}`}
                            className="inline-flex h-9 items-center rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5"
                          >
                            Manage members
                          </Link>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
