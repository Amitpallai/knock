import Link from "next/link";
import {
  Bot,
  Code2,
  KeyRound,
  Link2,
  ShieldCheck,
  Webhook,
} from "lucide-react";

export const dynamic = "force-dynamic";

const managementTools = [
  {
    title: "API keys",
    description: "Create and revoke environment-scoped API keys.",
    href: "/dashboard/api-keys",
    icon: KeyRound,
  },
  {
    title: "Service accounts",
    description: "Manage machine identities, scopes and client secrets.",
    href: "/dashboard/service-accounts",
    icon: Bot,
  },
  {
    title: "Signing keys",
    description: "Manage the RS256 keys used to sign access tokens.",
    href: "/dashboard/signing-keys",
    icon: ShieldCheck,
  },
  {
    title: "Redirect URIs",
    description: "Register the exact OAuth callback URLs for your apps.",
    href: "/dashboard/redirect-uris",
    icon: Link2,
  },
  {
    title: "Webhooks",
    description: "Configure webhook endpoints and rotate signing secrets.",
    href: "/dashboard/webhooks",
    icon: Webhook,
  },
];

const sdks = [
  {
    name: "@knock/nextjs",
    description:
      "Next.js authentication helpers, session access, protected routes and OAuth route handlers.",
    exports: "createKnockNextjs · auth · currentUser · protect · handlers",
  },
  {
    name: "@knock/react",
    description:
      "React authentication provider, hooks and ready-to-use authentication components.",
    exports:
      "KnockProvider · useAuth · useUser · useSession · SignInButton · UserButton",
  },
  {
    name: "@knock/sessions",
    description:
      "Verify Knock access tokens and validate session claims on your server.",
    exports: "createKnockSessionVerifier",
  },
  {
    name: "@knock/auth-core",
    description:
      "Core password hashing, password verification and session-token utilities.",
    exports: "hashPassword · verifyPassword · generateSessionToken · hashSessionToken",
  },
];

const surface =
  "rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none";

export default function DeveloperToolsPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-10 px-4 py-8 md:px-8 md:py-12">
        <header className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-violet-600 dark:text-violet-400">
            <Code2 className="size-4" />
            Developer platform
          </div>
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            Developer tools
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Manage credentials, machine identities, token signing, OAuth
            callbacks and event delivery. Explore the Knock SDK packages
            used to integrate authentication into your applications.
          </p>
        </header>

        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              Developer resources
            </h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Open an existing management page to configure a resource.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {managementTools.map((tool) => {
              const Icon = tool.icon;

              return (
                <Link
                  key={tool.href}
                  href={tool.href}
                  className={`${surface} group flex items-start gap-4 p-5 transition hover:border-violet-300 hover:shadow-md dark:hover:border-violet-500/30`}
                >
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300">
                    <Icon className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold group-hover:text-violet-600 dark:group-hover:text-violet-400">
                      {tool.title}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {tool.description}
                    </p>
                  </div>
                  <span className="text-zinc-400 transition group-hover:translate-x-1 group-hover:text-violet-500">
                    →
                  </span>
                </Link>
              );
            })}
          </div>
        </section>

        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              Knock SDK packages
            </h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              SDK packages currently maintained inside the Knock monorepo.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {sdks.map((sdk) => (
              <article key={sdk.name} className={`${surface} space-y-3 p-5`}>
                <div className="flex items-center gap-2">
                  <Code2 className="size-4 text-violet-500" />
                  <h3 className="font-semibold">{sdk.name}</h3>
                </div>
                <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {sdk.description}
                </p>
                <div className="rounded-lg bg-zinc-100 p-3 dark:bg-white/5">
                  <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    Main exports
                  </p>
                  <p className="mt-1 break-words font-mono text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                    {sdk.exports}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className={`${surface} space-y-3 p-5`}>
          <h2 className="font-semibold">SDK distribution status</h2>
          <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            These SDK packages are currently private workspace packages.
            Public package publishing and a complete Knock developer
            documentation site are not yet available. The package installation
            and publishing workflow should be completed before advertising
            public npm installation commands.
          </p>
        </section>
      </div>
    </main>
  );
}
