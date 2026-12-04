import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import ApiKeysManager from "./api-keys-manager";

export const dynamic = "force-dynamic";

export default async function ApiKeysPage() {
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
    <main className="min-h-screen p-6 text-zinc-900 md:p-9 dark:text-zinc-100">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
            API keys
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
            Create and revoke keys for a single environment. The full secret is
            shown once, right after you create it.
          </p>
        </header>

        <ApiKeysManager environments={environments} />
      </div>
    </main>
  );
}