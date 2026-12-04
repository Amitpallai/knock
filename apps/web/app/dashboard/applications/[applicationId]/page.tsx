import Link from "next/link";
import { notFound } from "next/navigation";
import {
  getApplicationDetails,
  GetApplicationError,
} from "@knock/auth-server";
import { requirePlatformUser } from "@/lib/platform-auth";
import { ApplicationSettingsForm } from "./application-settings-form";
import { DomainManagement } from "./domain-management";
import { DeleteApplication } from "./delete-application";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{
    applicationId: string;
  }>;
};

/* ------------------------------------------------------------------ */
/* Small presentational helpers (server-safe, no client JS)            */
/* ------------------------------------------------------------------ */

function BackArrow() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-3.5 transition-transform group-hover:-translate-x-0.5"
      aria-hidden="true"
    >
      <path d="M10 3 5 8l5 5" />
    </svg>
  );
}

function Panel({
  title,
  description,
  children,
  className = "",
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-border bg-card text-card-foreground shadow-sm ${className}`}
    >
      <div className="border-b border-border px-5 py-4 md:px-6">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      <div className="p-5 md:p-6">{children}</div>
    </section>
  );
}

const environmentTone: Record<string, string> = {
  production:
    "bg-emerald-500/10 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/25",
  staging:
    "bg-amber-500/10 text-amber-700 ring-amber-600/20 dark:bg-amber-400/10 dark:text-amber-300 dark:ring-amber-400/25",
  development:
    "bg-sky-500/10 text-sky-700 ring-sky-600/20 dark:bg-sky-400/10 dark:text-sky-300 dark:ring-sky-400/25",
};

const neutralTone =
  "bg-muted text-muted-foreground ring-border dark:bg-muted/60";

function EnvironmentBadge({ type }: { type: string }) {
  const tone = environmentTone[String(type).toLowerCase()] ?? neutralTone;

  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${tone}`}
    >
      {String(type).toLowerCase()}
    </span>
  );
}

type KeyStatus = "active" | "expired" | "revoked";

function getKeyStatus(key: {
  revokedAt?: Date | string | null;
  expiresAt?: Date | string | null;
}): KeyStatus {
  if (key.revokedAt) return "revoked";
  if (key.expiresAt && new Date(key.expiresAt) < new Date()) return "expired";
  return "active";
}

const statusStyles: Record<KeyStatus, { label: string; badge: string; dot: string }> = {
  active: {
    label: "Active",
    badge:
      "bg-emerald-500/10 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/25",
    dot: "bg-emerald-500 dark:bg-emerald-400",
  },
  expired: {
    label: "Expired",
    badge:
      "bg-amber-500/10 text-amber-700 ring-amber-600/20 dark:bg-amber-400/10 dark:text-amber-300 dark:ring-amber-400/25",
    dot: "bg-amber-500 dark:bg-amber-400",
  },
  revoked: {
    label: "Revoked",
    badge:
      "bg-red-500/10 text-red-700 ring-red-600/20 dark:bg-red-400/10 dark:text-red-300 dark:ring-red-400/25",
    dot: "bg-red-500 dark:bg-red-400",
  },
};

function StatusBadge({ status }: { status: KeyStatus }) {
  const s = statusStyles[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.badge}`}
    >
      <span className={`size-1.5 rounded-full ${s.dot}`} aria-hidden="true" />
      {s.label}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default async function ApplicationDetailsPage({ params }: Props) {
  const user = await requirePlatformUser();
  const { applicationId } = await params;

  let application;

  try {
    application = await getApplicationDetails({
      userId: user.id,
      applicationId,
    });
  } catch (error) {
    if (error instanceof GetApplicationError && error.code === "NOT_FOUND") {
      notFound();
    }

    throw error;
  }

  const totalKeys = application.environments.reduce(
    (sum, env) => sum + env.apiKeys.length,
    0,
  );

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full max-w-5xl space-y-8 px-4 py-8 md:px-8 md:py-12">
        {/* ---------------------------------------------------------- */}
        {/* Header                                                      */}
        {/* ---------------------------------------------------------- */}
        <header className="space-y-5">
          <Link
            href="/dashboard/applications"
            className="group inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-violet-700 outline-none transition-colors hover:text-violet-900 focus-visible:ring-2 focus-visible:ring-violet-500/60 dark:text-violet-400 dark:hover:text-violet-300"
          >
            <BackArrow />
            Back to applications
          </Link>

          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0">
              <h1 className="truncate text-3xl font-bold tracking-tight md:text-4xl">
                {application.name}
              </h1>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                <span>Slug</span>
                <code className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                  {application.slug}
                </code>
              </p>
            </div>

            <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
              <div
                className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-violet-500/10 text-sm font-semibold text-violet-700 dark:bg-violet-400/10 dark:text-violet-300"
                aria-hidden="true"
              >
                {application.workspace.name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium leading-tight">
                  {application.workspace.name}
                </p>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {application.workspace.slug}
                </p>
              </div>
            </div>
          </div>

          <Link
            href={`/dashboard/applications/${encodeURIComponent(application.id)}/get-started`}
            className="inline-flex h-10 items-center rounded-lg bg-violet-600 px-4 text-sm font-medium text-white transition hover:bg-violet-500"
          >
            View setup guide
          </Link>
        </header>

        {/* ---------------------------------------------------------- */}
        {/* Settings                                                    */}
        {/* ---------------------------------------------------------- */}
        <Panel
          title="Application settings"
          description="Update your application name."
        >
          <ApplicationSettingsForm
            applicationId={application.id}
            initialName={application.name}
          />
        </Panel>

        {/* ---------------------------------------------------------- */}
        {/* Environments                                                */}
        {/* ---------------------------------------------------------- */}
        <section aria-labelledby="environments-heading" className="space-y-4">
          <div>
            <h2
              id="environments-heading"
              className="text-base font-semibold tracking-tight"
            >
              Environments
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Use an environment ID to connect your app to Knock.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {application.environments.map((environment) => {
              const domainCount = environment.domains.length;

              return (
                <article
                  key={environment.id}
                  className="flex flex-col rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-semibold leading-tight">
                      {environment.name}
                    </h3>
                    <EnvironmentBadge type={environment.type} />
                  </div>

                  <div className="mt-4">
                    <p className="text-xs font-medium text-muted-foreground">
                      Environment ID
                    </p>
                    <code className="mt-1.5 block break-all rounded-lg border border-border bg-muted px-2.5 py-2 font-mono text-xs leading-relaxed">
                      {environment.id}
                    </code>
                  </div>

                  <p className="mt-4 border-t border-border pt-3 text-sm text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      {domainCount}
                    </span>{" "}
                    {domainCount === 1 ? "domain" : "domains"}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        {/* ---------------------------------------------------------- */}
        {/* Domains                                                     */}
        {/* ---------------------------------------------------------- */}
        <section className="rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-sm md:p-6">
          <DomainManagement environments={application.environments} />
        </section>

        {/* ---------------------------------------------------------- */}
        {/* API keys                                                    */}
        {/* ---------------------------------------------------------- */}
        <Panel
          title="API keys"
          description={
            totalKeys === 0
              ? "Keys you create will appear here, grouped by environment."
              : `${totalKeys} ${totalKeys === 1 ? "key" : "keys"} across ${
                  application.environments.length
                } ${
                  application.environments.length === 1
                    ? "environment"
                    : "environments"
                }.`
          }
        >
          <div className="space-y-6">
            {application.environments.map((environment) => (
              <div key={environment.id}>
                <div className="mb-3 flex items-center gap-2">
                  <h3 className="text-sm font-medium">{environment.name}</h3>
                  <EnvironmentBadge type={environment.type} />
                </div>

                {environment.apiKeys.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
                    No API keys in this environment.
                  </p>
                ) : (
                  <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                    {environment.apiKeys.map((key) => {
                      const status = getKeyStatus(key);
                      const inactive = status !== "active";

                      return (
                        <li
                          key={key.id}
                          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-background px-4 py-3"
                        >
                          <div className="min-w-0">
                            <p
                              className={`truncate text-sm font-medium ${
                                inactive ? "text-muted-foreground" : ""
                              }`}
                            >
                              {key.name}
                            </p>
                            <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                              {key.prefix}…
                            </p>
                          </div>
                          <StatusBadge status={status} />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </Panel>

        {/* ---------------------------------------------------------- */}
        {/* Danger zone                                                 */}
        {/* ---------------------------------------------------------- */}
        {application.currentUserRole === "OWNER" && (
            <DeleteApplication
              applicationId={application.id}
              applicationName={application.name}
            />
        )}
      </div>
    </main>
  );
}