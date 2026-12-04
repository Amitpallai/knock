import Link from "next/link";
import {
  getPlatformDashboardData,
  listWorkspaceMembers,
} from "@knock/auth-server";
import { requirePlatformUser } from "@/lib/platform-auth";
import MembersManager from "./members-manager";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{ workspaceId?: string }>;
};

export default async function MembersPage({ searchParams }: PageProps) {
  const user = await requirePlatformUser();
  const [{ workspaceId }, data] = await Promise.all([
    searchParams,
    getPlatformDashboardData(user.id),
  ]);

  const manageableWorkspaces = data.workspaces.filter(
    (workspace): workspace is (typeof data.workspaces)[number] & {
      role: "OWNER" | "ADMIN";
    } => workspace.role === "OWNER" || workspace.role === "ADMIN",
  );

  if (manageableWorkspaces.length === 0) {
    return (
      <main className="min-h-screen p-6 text-zinc-900 md:p-9 dark:text-zinc-100">
        <div className="mx-auto max-w-6xl">
          <h1 className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
            Members
          </h1>

          <div className="mt-8 max-w-xl rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none">
            <h2 className="font-semibold text-zinc-900 dark:text-white">
              You cannot manage members yet
            </h2>
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
              Only workspace owners and admins can invite people and change roles.
              Ask an owner to make you an admin, then come back to this page.
            </p>
            <Link
              href="/dashboard"
              className="mt-5 inline-flex h-10 items-center rounded-lg border border-zinc-300 px-4 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/5"
            >
              Back to dashboard
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const selectedWorkspace =
    manageableWorkspaces.find((workspace) => workspace.id === workspaceId) ??
    manageableWorkspaces[0]!;

  const result = await listWorkspaceMembers({
    userId: user.id,
    workspaceId: selectedWorkspace.id,
  });

  return (
    <main className="min-h-screen p-6 text-zinc-900 md:p-9 dark:text-zinc-100">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
            Members
          </h1>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
            Control who can access your workspace and what they can do.
          </p>
        </header>

        <MembersManager
          currentUserId={user.id}
          actorRole={selectedWorkspace.role}
          workspaces={manageableWorkspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            slug: workspace.slug,
            role: workspace.role,
          }))}
          selectedWorkspaceId={selectedWorkspace.id}
          initialMembers={result.members.map((member) => ({
            id: member.id,
            role: member.role,
            createdAt: member.createdAt.toISOString(),
            user: member.user,
          }))}
          initialInvitations={result.invitations
            .filter(
              (invitation) =>
                invitation.status === "PENDING" && invitation.role !== "OWNER",
            )
            .map((invitation) => ({
              id: invitation.id,
              email: invitation.email,
              role: invitation.role as Exclude<typeof invitation.role, "OWNER">,
              status: "PENDING" as const,
              expiresAt: invitation.expiresAt.toISOString(),
              createdAt: invitation.createdAt.toISOString(),
              invitedBy: invitation.invitedBy,
            }))}
        />
      </div>
    </main>
  );
}