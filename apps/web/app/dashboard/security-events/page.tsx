import { requirePlatformUser } from "@/lib/platform-auth";
import {
  getPlatformDashboardData,
  hasWorkspacePermission,
} from "@knock/auth-server";
import SecurityEventsManager from "./security-events-manager";

export const dynamic = "force-dynamic";

export default async function SecurityEventsPage() {
  const user = await requirePlatformUser();
  const data = await getPlatformDashboardData(user.id);
  const environments = data.workspaces
    .filter((workspace) =>
      hasWorkspacePermission(workspace.role, "security.manage"),
    )
    .flatMap((workspace) =>
      workspace.applications.flatMap((application) =>
        application.environments.map((environment) => ({
          id: environment.id,
          name: environment.name,
          type: environment.type,
          applicationName: application.name,
          workspaceName: workspace.name,
        })),
      ),
    );

  return (
    <main className="mx-auto w-full max-w-7xl space-y-8">
      <header>
        <p className="text-sm font-medium text-violet-600 dark:text-violet-400">
          Environment monitoring
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-950 dark:text-white">
          Security events
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">
          Review recent authentication outcomes, risk scores, suspicious
          activity, and trusted-device signals for environments you manage.
        </p>
      </header>
      <SecurityEventsManager environments={environments} />
    </main>
  );
}
