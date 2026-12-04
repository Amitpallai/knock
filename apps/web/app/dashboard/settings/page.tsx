import type { Metadata } from "next";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requirePlatformUser } from "@/lib/platform-auth";

export const metadata: Metadata = {
  title: "Settings | Knock",
  description: "Manage your Knock account, workspace, security, and developer settings.",
};

type SettingsItem = {
  label: string;
  detail: string;
  href: string;
};

function SettingsCard({
  title,
  description,
  items,
}: {
  title: string;
  description: string;
  items: SettingsItem[];
}) {
  return (
    <Card className="border-white/10 bg-white/3 text-white">
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription className="text-zinc-400">
          {description}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-1">
        {items.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="group flex items-center justify-between gap-4 rounded-lg border border-transparent p-3 transition hover:border-white/10 hover:bg-white/4"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-zinc-100">
                {item.label}
              </p>
              <p className="mt-1 text-xs leading-5 text-zinc-500">
                {item.detail}
              </p>
            </div>

            <span
              aria-hidden="true"
              className="shrink-0 text-lg text-zinc-500 transition group-hover:translate-x-1 group-hover:text-violet-400"
            >
              →
            </span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

export default async function SettingsPage() {
  const user = await requirePlatformUser();

  const sections: {
    title: string;
    description: string;
    items: SettingsItem[];
  }[] = [
    {
      title: "Account",
      description: "Your Knock platform identity and personal account.",
      items: [
        {
          label: "Account portal",
          detail: "Manage your profile, linked accounts, and personal account settings.",
          href: "/oauth/account",
        },
        {
          label: "Authentication and security",
          detail: "Review authentication capabilities, MFA, passkeys, and security resources.",
          href: "/dashboard/authentication",
        },
        {
          label: "Security events",
          detail: "Review environment-scoped login risk and suspicious activity.",
          href: "/dashboard/security-events",
        },
        {
          label: "Application health",
          detail: "Check core services and recent authentication activity.",
          href: "/dashboard/health",
        },
      ],
    },
    {
      title: "Workspace",
      description: "Manage your Knock team and workspace access.",
      items: [
        {
          label: "Workspace management",
          detail: "View your workspaces, create a workspace, and manage workspace details.",
          href: "/dashboard/workspaces",
        },
        {
          label: "Workspace members",
          detail: "Invite teammates, manage roles, and review pending invitations.",
          href: "/dashboard/members",
        },
      ],
    },
    {
      title: "Applications and users",
      description: "Manage applications and customer identity resources.",
      items: [
        {
          label: "Applications",
          detail: "View registered applications and their environments.",
          href: "/dashboard/applications",
        },
        {
          label: "Customer users",
          detail: "Browse customer identities belonging to your application environments.",
          href: "/dashboard/users",
        },
        {
          label: "Customer organizations",
          detail: "Review organizations created by your customers.",
          href: "/dashboard/organizations",
        },
      ],
    },
    {
      title: "Developer credentials",
      description: "Manage credentials used by applications and integrations.",
      items: [
        {
          label: "API keys",
          detail: "Manage environment API credentials.",
          href: "/dashboard/api-keys",
        },
        {
          label: "Signing keys",
          detail: "Review and rotate token-signing keys.",
          href: "/dashboard/signing-keys",
        },
        {
          label: "Service accounts",
          detail: "Manage machine-to-machine identities and credentials.",
          href: "/dashboard/service-accounts",
        },
        {
          label: "Redirect URIs",
          detail: "Manage permitted OAuth callback destinations.",
          href: "/dashboard/redirect-uris",
        },
      ],
    },
    {
      title: "Integrations",
      description: "Manage external endpoints and developer resources.",
      items: [
        {
          label: "Webhooks",
          detail: "Create endpoints, update destinations, and rotate webhook secrets.",
          href: "/dashboard/webhooks",
        },
        {
          label: "Developer tools",
          detail: "Explore SDK packages and available developer integrations.",
          href: "/dashboard/developer-tools",
        },
      ],
    },
  ];

  const initial = (user.name || user.email).trim().charAt(0).toUpperCase();

  return (
    <div className="min-h-screen p-6 md:p-9">
      <header className="mb-8">
        <p className="text-sm font-medium text-violet-400">
          PREFERENCES AND CONFIGURATION
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">Settings</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
          Manage your platform account, workspace access, application resources,
          security, and developer integrations from one place.
        </p>
      </header>

      <Card className="mb-6 border-white/10 bg-white/3 text-white">
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-lg font-semibold text-violet-300">
            {initial}
          </div>

          <div className="min-w-0">
            <p className="font-semibold">
              {user.name || "Your account"}
            </p>
            <p className="mt-1 break-all text-sm text-zinc-400">
              {user.email}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Knock platform account
            </p>
          </div>

          <div className="sm:ml-auto">
            <Link
              href="/oauth/account"
              className="inline-flex items-center justify-center rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-white/6"
            >
              Manage account
            </Link>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        {sections.map((section) => (
          <SettingsCard
            key={section.title}
            title={section.title}
            description={section.description}
            items={section.items}
          />
        ))}
      </div>

      <p className="mt-6 text-xs leading-5 text-zinc-500">
        Some workspace and application resources require specific workspace
        permissions. Settings links open the existing management pages;
        changes are governed by their respective access controls.
      </p>
    </div>
  );
}
