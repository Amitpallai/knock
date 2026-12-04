import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import AnalyticsManager from "./analytics-manager";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const user = await requirePlatformUser();
  const data = await getPlatformDashboardData(user.id);
  const environments = data.workspaces
    .filter((workspace) =>
      ["OWNER", "ADMIN", "DEVELOPER"].includes(workspace.role),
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
          Environment analytics
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-950 dark:text-white">
          Authentication analytics
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">
          Review recorded sign-in and sign-up outcomes alongside current
          identity, session, MFA, passkey, social identity, and organization
          totals.
        </p>
      </header>
      <AnalyticsManager environments={environments} />
    </main>
  );
}
