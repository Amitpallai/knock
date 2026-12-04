import { requirePlatformUser } from "@/lib/platform-auth";
import HealthManager from "./health-manager";

export const dynamic = "force-dynamic";

export default async function HealthPage() {
  await requirePlatformUser();

  return (
    <main className="mx-auto w-full max-w-7xl space-y-8">
      <header>
        <p className="text-sm font-medium text-violet-600 dark:text-violet-400">
          Platform monitoring
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-950 dark:text-white">
          Application health
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">
          Check core service availability and review recent authentication
          activity across your workspaces.
        </p>
      </header>
      <HealthManager />
    </main>
  );
}
