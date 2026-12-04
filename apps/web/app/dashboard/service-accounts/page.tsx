import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import ServiceAccountsManager from "./service-accounts-manager";

export const dynamic = "force-dynamic";

export default async function ServiceAccountsPage() {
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

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full max-w-5xl space-y-8 px-4 py-8 md:px-8 md:py-12">
        <header className="space-y-3">
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            Service accounts
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Create machine identities for server-to-server authentication.
            Client secrets are shown only once, when you create or rotate them.
          </p>
        </header>

        <ServiceAccountsManager environments={environments} />
      </div>
    </main>
  );
}