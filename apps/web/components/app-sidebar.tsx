"use client";

import * as React from "react";
import Link from "next/link";
import {
  AppWindow,
  Bot,
  Building2,
  Code2,
  Fingerprint,
  House,
  KeyRound,
  Link2,
  PanelsTopLeft,
  Settings,
  ShieldCheck,
  UserRound,
  Users,
  Webhook,
} from "lucide-react";

import SignOutButton from "@/components/sign-out-button";
import ThemeToggle from "@/components/theme-toggle";
import { NavMain, type NavGroup } from "@/components/nav-main";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";

type Workspace = {
  id: string;
  name: string;
  slug: string;
  role: "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
};

type AppSidebarProps = React.ComponentProps<typeof Sidebar> & {
  user: { name: string | null; email: string };
  workspaces: Workspace[];
};

export function AppSidebar({ user, workspaces, ...props }: AppSidebarProps) {
  const canManageMembers = workspaces.some(
    (workspace) => workspace.role === "OWNER" || workspace.role === "ADMIN",
  );

  const groups: NavGroup[] = [
    {
      label: "Platform",
      items: [
        { title: "Overview", url: "/dashboard", icon: <House /> },
        { title: "Workspace Management", url: "/dashboard/workspaces", icon: <PanelsTopLeft /> },
        { title: "Applications", url: "/dashboard/applications", icon: <AppWindow /> },
        { title: "Authentication & Security", url: "/dashboard/authentication", icon: <Fingerprint /> },
      ],
    },
    {
      label: "People",
      items: canManageMembers
        ? [
            { title: "Members", url: "/dashboard/members", icon: <Users /> },
            { title: "Users", url: "/dashboard/users", icon: <UserRound /> },
            { title: "Organizations", url: "/dashboard/organizations", icon: <Building2 /> },
          ]
        : [],
    },
    {
      label: "Developers",
      items: [
        { title: "API Keys", url: "/dashboard/api-keys", icon: <KeyRound /> },
        { title: "Service Accounts", url: "/dashboard/service-accounts", icon: <Bot /> },
        { title: "Signing Keys", url: "/dashboard/signing-keys", icon: <ShieldCheck /> },
        { title: "Redirect URIs", url: "/dashboard/redirect-uris", icon: <Link2 /> },
        { title: "Webhooks", url: "/dashboard/webhooks", icon: <Webhook /> },
        { title: "Developer Tools", url: "/dashboard/developer-tools", icon: <Code2 /> },
      ],
    },
    {
      label: "Account",
      items: [{ title: "Settings", url: "/dashboard/settings", icon: <Settings /> }],
    },
  ];

  const initial = (user.name || user.email).charAt(0).toUpperCase();

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader className="p-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link href="/dashboard" />}
              size="lg"
              tooltip="Knock"
            >
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-sm font-bold text-white shadow-sm dark:bg-violet-500"
                aria-hidden="true"
              >
                A
              </span>
              <span className="truncate text-base font-semibold tracking-tight">
                Knock
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <NavMain groups={groups} />
      </SidebarContent>

      <SidebarFooter className="gap-3 border-t border-sidebar-border p-3">
        <div className="flex min-w-0 items-center gap-2.5 px-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <div
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
            aria-hidden="true"
          >
            {initial}
          </div>
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <p className="truncate text-sm font-medium">
              {user.name || "Platform Owner"}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {user.email}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 group-data-[collapsible=icon]:flex-col">
          <div className="group-data-[collapsible=icon]:hidden">
            <ThemeToggle />
          </div>
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:w-full">
            <SignOutButton />
          </div>
        </div>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}