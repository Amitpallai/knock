import type { ReactNode } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import WorkspaceSwitcher from "@/components/workspace-switcher";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";

type Workspace = {
  id: string;
  name: string;
  slug: string;
  role: "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
};

export default function DashboardShell({
  children,
  user,
  workspaces,
}: {
  children: ReactNode;
  user: { name: string | null; email: string };
  workspaces: Workspace[];
}) {
  return (
    <SidebarProvider>
      <AppSidebar user={user} workspaces={workspaces} />

      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-40 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-background/95 px-3 backdrop-blur sm:px-4">
          <SidebarTrigger />



          <div className="h-5 w-px shrink-0 bg-border" />

          <WorkspaceSwitcher workspaces={workspaces} />

          <div className="hidden h-5 w-px shrink-0 bg-border sm:block" />
        </header>

        <div className="min-w-0 flex-1">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
