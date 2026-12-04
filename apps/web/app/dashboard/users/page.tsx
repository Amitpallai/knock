import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import UsersManager from "./users-manager";

export const dynamic = "force-dynamic";

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ environmentId?: string }>;
}) {
  const query = await searchParams;
  const user = await requirePlatformUser();
  const data = await getPlatformDashboardData(user.id);

  const environments = data.workspaces
    .filter(
      (workspace) =>
        workspace.role === "OWNER" || workspace.role === "ADMIN",
    )
    .flatMap((workspace) =>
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
      <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-8 md:px-8 md:py-12">
        <header className="space-y-3">
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            Users
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Manage customer profiles, account status, verification, security
            history, exports, and recoverable account deletion.
          </p>
        </header>

        <UsersManager
          environments={environments}
          initialEnvironmentId={query.environmentId}
        />
      </div>
    </main>
  );
}
