import Link from "next/link";
import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import SecurityPolicyManager from "./security-policy-manager";

export const dynamic = "force-dynamic";

const cardClass =
  "rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.03] dark:shadow-none";

const linkClass =
  "inline-flex items-center text-sm font-semibold text-violet-600 hover:text-violet-500 dark:text-violet-400";

export default async function AuthenticationPage() {
  const user = await requirePlatformUser();
  const data = await getPlatformDashboardData(user.id);

  const environments = data.workspaces.flatMap((workspace) =>
    workspace.applications.flatMap((application) =>
      application.environments.map((environment) => ({
        id: environment.id,
        name: environment.name,
        type: environment.type,
        applicationName: application.name,
        workspaceName: workspace.name,
        role: workspace.role,
      })),
    ),
  );

  const canManageCustomerDirectory = data.workspaces.some(
    (workspace) => workspace.role === "OWNER" || workspace.role === "ADMIN",
  );

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground md:px-8 md:py-12">
      <div className="mx-auto w-full max-w-6xl space-y-10">
        <header className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-violet-600 dark:text-violet-400">
            <span className="size-2 rounded-full bg-violet-500" />
            Authentication platform
          </div>

          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            Authentication &amp; Security
          </h1>

          <p className="max-w-3xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Explore the authentication methods and security capabilities
            available in Knock. Manage existing environment-level
            configuration using the tools below.
          </p>
        </header>

        <section className="grid gap-4 sm:grid-cols-3">
          <div className={cardClass}>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Applications
            </p>
            <p className="mt-2 text-3xl font-bold tabular-nums">
              {data.workspaces.reduce(
                (total, workspace) => total + workspace.applications.length,
                0,
              )}
            </p>
          </div>

          <div className={cardClass}>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Environments
            </p>
            <p className="mt-2 text-3xl font-bold tabular-nums">
              {environments.length}
            </p>
          </div>

          <div className={cardClass}>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Supported identity providers
            </p>
            <p className="mt-2 text-3xl font-bold tabular-nums">2</p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Google and GitHub
            </p>
          </div>
        </section>

        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold">Authentication methods</h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Capabilities implemented in the customer authentication flows.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <article className={cardClass}>
              <h3 className="font-semibold">Email and password</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                Password-based registration and sign-in, email verification,
                password reset, and session revocation.
              </p>
              <p className="mt-4 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Implemented
              </p>
            </article>

            <article className={cardClass}>
              <h3 className="font-semibold">Social authentication</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                Google and GitHub identity linking and social identity
                support in customer authentication flows.
              </p>
              <p className="mt-4 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Implemented
              </p>
            </article>

            <article className={cardClass}>
              <h3 className="font-semibold">Multi-factor authentication</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                TOTP-based MFA enrollment and challenges, with recovery codes.
              </p>
              <p className="mt-4 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Implemented
              </p>
            </article>

            <article className={cardClass}>
              <h3 className="font-semibold">Passkeys</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                Passkey credential registration and authentication support
                for customer accounts.
              </p>
              <p className="mt-4 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Implemented
              </p>
            </article>

            <article className={cardClass}>
              <h3 className="font-semibold">Session security</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                Customer sessions, expiration, revocation, and session
                activity tracking.
              </p>
              <p className="mt-4 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Implemented
              </p>
            </article>

            <article className={cardClass}>
              <h3 className="font-semibold">Enterprise SSO</h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                Organization-level SSO configuration and enforcement for
                supported enterprise identity providers.
              </p>
              <p className="mt-4 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Implemented
              </p>
            </article>
          </div>
        </section>

        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold">Security configuration</h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Open the existing management pages for these settings.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <article className={cardClass}>
              <h3 className="font-semibold">Token signing keys</h3>
              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
                Manage environment signing keys used for RS256 token signing.
                Private keys remain encrypted and are not displayed.
              </p>
              <Link className={`${linkClass} mt-4`} href="/dashboard/signing-keys">
                Manage signing keys →
              </Link>
            </article>

            <article className={cardClass}>
              <h3 className="font-semibold">OAuth redirect URIs</h3>
              <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
                Manage registered callback URLs used by OAuth applications.
              </p>
              <Link className={`${linkClass} mt-4`} href="/dashboard/redirect-uris">
                Manage redirect URIs →
              </Link>
            </article>

            {canManageCustomerDirectory && (
              <article className={cardClass}>
                <h3 className="font-semibold">Customer organizations and SSO</h3>
                <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
                  Open the customer organization directory to manage
                  organization-level enterprise features.
                </p>
                <Link className={`${linkClass} mt-4`} href="/dashboard/organizations">
                  Manage organizations →
                </Link>
              </article>
            )}

            {canManageCustomerDirectory && (
              <article className={cardClass}>
                <h3 className="font-semibold">Customer user directory</h3>
                <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
                  Inspect customer identities belonging to your application
                  environments.
                </p>
                <Link className={`${linkClass} mt-4`} href="/dashboard/users">
                  View customer users →
                </Link>
              </article>
            )}
          </div>
        </section>

        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold">Your environments</h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Authentication resources are scoped to individual environments.
            </p>
          </div>

          <div className={`${cardClass} overflow-hidden p-0`}>
            {environments.length === 0 ? (
              <p className="p-5 text-sm text-zinc-600 dark:text-zinc-400">
                No application environments are available yet. Create an
                application to get started.
              </p>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-white/10">
                {environments.map((environment) => (
                  <div
                    key={environment.id}
                    className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="font-medium">{environment.name}</p>
                      <p className="mt-1 truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {environment.workspaceName} / {environment.applicationName}
                      </p>
                    </div>
                    <span className="w-fit rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:bg-white/10 dark:text-zinc-300">
                      {environment.type}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <SecurityPolicyManager environments={environments} />

        <section className={cardClass}>
          <h2 className="text-xl font-semibold">Authentication operations</h2>
          <p className="mt-2 max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">
            Inspect recent risk signals and review service availability and
            authentication activity for your applications.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link className={linkClass} href="/dashboard/security-events">
              View security events →
            </Link>
            <Link className={linkClass} href="/dashboard/health">
              Application health →
            </Link>
          </div>
        </section>

        <section className={cardClass}>
          <h2 className="text-xl font-semibold">Authentication analytics</h2>
          <p className="mt-2 max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">
            Review sign-in and sign-up outcomes, active sessions, identity
            adoption, and configurable environment-specific retention.
          </p>
          <Link className={`${linkClass} mt-4`} href="/dashboard/analytics">
            View analytics →
          </Link>
        </section>

        <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-500">
          Authentication methods shown here describe implemented customer
          authentication capabilities. Application-wide authentication
          policies and social provider credentials are not configurable from
          this page.
        </p>
      </div>
    </main>
  );
}
