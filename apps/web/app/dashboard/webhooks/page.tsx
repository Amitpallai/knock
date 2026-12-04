import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformDashboardData } from "@knock/auth-server";
import WebhooksManager from "./webhooks-manager";

export const dynamic = "force-dynamic";

export default async function WebhooksPage() {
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
    <div className="mx-auto w-full max-w-7xl space-y-8">
      <div>
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl border border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/20 dark:bg-violet-500/10 dark:text-violet-300">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-5"
              aria-hidden="true"
            >
              <path d="M12 3v18" />
              <path d="M5 7h14" />
              <path d="M5 17h14" />
              <path d="M7 7a2 2 0 1 0-4 0v2a2 2 0 0 0 4 0V7Z" />
              <path d="M21 7a2 2 0 1 0-4 0v2a2 2 0 0 0 4 0V7Z" />
              <path d="M7 15a2 2 0 1 0-4 0v2a2 2 0 0 0 4 0v-2Z" />
              <path d="M21 15a2 2 0 1 0-4 0v2a2 2 0 0 0 4 0v-2Z" />
            </svg>
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-white">
              Webhooks
            </h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Send application events to your services through secure webhook endpoints.
            </p>
          </div>
        </div>
      </div>

      <WebhooksManager environments={environments} />
    </div>
  );
}
