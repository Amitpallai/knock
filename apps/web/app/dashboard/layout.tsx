import type { ReactNode } from "react";
import { requirePlatformUser } from "@/lib/platform-auth";
import { getPlatformWorkspaceOptions } from "@knock/auth-server";
import DashboardShell from "@/components/dashboard-shell";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  const user = await requirePlatformUser();
  const workspaces = await getPlatformWorkspaceOptions(user.id);

  return (
    <DashboardShell user={user} workspaces={workspaces}>
      {children}
    </DashboardShell>
  );
}
