import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import WorkspacesManager from "./workspaces-manager";

export const dynamic = "force-dynamic";

export default async function WorkspacesPage() {
  const user = await requirePlatformUser();
  const data = await getPlatformDashboardData(user.id);

  const workspaces = data.workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    role: workspace.role,
    deletionScheduledAt: workspace.deletionScheduledAt?.toISOString() ?? null,
    applicationCount: workspace.applications.length,
    environmentCount: workspace.applications.reduce(
      (total, application) => total + application.environments.length,
      0,
    ),
    applications: workspace.applications.map((application) => ({
      id: application.id,
      name: application.name,
      slug: application.slug,
      environmentCount: application.environments.length,
    })),
  }));

  return (
    <main className="min-h-screen p-6 text-zinc-900 md:p-9 dark:text-zinc-100">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8">
          <p className="text-sm font-medium text-violet-600 dark:text-violet-400">
            PLATFORM MANAGEMENT
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
            Workspace Management
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Manage your Knock workspaces, review applications and
            environments, and control team access.
          </p>
        </header>

        <WorkspacesManager workspaces={workspaces} />
      </div>
    </main>
  );
}
