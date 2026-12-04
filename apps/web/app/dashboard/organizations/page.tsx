import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import OrganizationsManager from "./organizations-manager";

export const dynamic = "force-dynamic";

export default async function OrganizationsPage() {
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
            Organizations
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            View organizations created by customers in your application
            environments, including their member counts. This directory is
            read-only.
          </p>
        </header>

        <OrganizationsManager environments={environments} />
      </div>
    </main>
  );
}
