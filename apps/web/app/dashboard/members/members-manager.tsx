"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";

type Role = "OWNER" | "ADMIN" | "DEVELOPER" | "BILLING" | "VIEWER";
type ManagedRole = Exclude<Role, "OWNER">;
type Tab = "members" | "pending";

type WorkspaceOption = {
  id: string;
  name: string;
  slug: string;
  role: "OWNER" | "ADMIN";
};

type Member = {
  id: string;
  role: Role;
  createdAt: string;
  user: {
    id: string;
    email: string;
    name: string | null;
    imageUrl: string | null;
  };
};

type Invitation = {
  id: string;
  email: string;
  role: ManagedRole;
  status: "PENDING";
  expiresAt: string;
  createdAt: string;
  invitedBy: {
    id: string;
    name: string | null;
    email: string;
  };
};

type Props = {
  currentUserId: string;
  actorRole: "OWNER" | "ADMIN";
  workspaces: WorkspaceOption[];
  selectedWorkspaceId: string;
  initialMembers: Member[];
  initialInvitations: Invitation[];
};

const roles: ManagedRole[] = ["ADMIN", "DEVELOPER", "BILLING", "VIEWER"];

const roleLabels: Record<Role, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  DEVELOPER: "Developer",
  BILLING: "Billing",
  VIEWER: "Viewer",
};

const roleDescriptions: Record<Role, string> = {
  OWNER: "Full workspace control",
  ADMIN: "Manage members and workspace resources",
  DEVELOPER: "Manage development resources",
  BILLING: "Access billing-related features",
  VIEWER: "Read-only workspace access",
};

// Shared theme-aware class strings
const panel =
  "rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none";
const muted = "text-zinc-600 dark:text-zinc-400";
const label = "mb-1.5 block text-sm font-medium text-zinc-800 dark:text-zinc-200";
const field =
  "w-full rounded-lg border border-zinc-300 bg-white text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 dark:border-white/10 dark:bg-black/20 dark:text-white dark:placeholder:text-zinc-600";
const selectField =
  "rounded-lg border border-zinc-300 bg-white text-zinc-900 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 dark:border-white/10 dark:bg-[#11111b] dark:text-white";
const ghostBtn =
  "h-9 rounded-lg border border-zinc-300 px-3 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5";
const dangerBtn =
  "h-9 rounded-lg border border-red-200 px-3 text-xs font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50 dark:border-red-500/20 dark:text-red-300 dark:hover:bg-red-500/10";
const dangerSolidBtn =
  "h-9 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-500 disabled:opacity-50";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(
    new Date(value),
  );
}

function displayName(member: Member) {
  return member.user.name?.trim() || member.user.email;
}

function RoleBadge({ role }: { role: Role }) {
  const elevated = role === "OWNER" || role === "ADMIN";
  return (
    <span
      title={roleDescriptions[role]}
      className={
        elevated
          ? "rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700 dark:border-violet-500/20 dark:bg-violet-500/10 dark:text-violet-300"
          : "rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 dark:border-white/10 dark:bg-white/5 dark:text-zinc-300"
      }
    >
      {roleLabels[role]}
    </span>
  );
}

export default function MembersManager({
  currentUserId,
  actorRole,
  workspaces,
  selectedWorkspaceId,
  initialMembers,
  initialInvitations,
}: Props) {
  const router = useRouter();

  const [members, setMembers] = useState(initialMembers);
  const [invitations, setInvitations] = useState(initialInvitations);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<ManagedRole>("DEVELOPER");
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [tab, setTab] = useState<Tab>("members");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const canInviteAdmin = actorRole === "OWNER";
  const selectedWorkspace = workspaces.find(
    (workspace) => workspace.id === selectedWorkspaceId,
  );

  const visibleRoles = canInviteAdmin
    ? roles
    : roles.filter((role) => role !== "ADMIN");

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (member) =>
        displayName(member).toLowerCase().includes(q) ||
        member.user.email.toLowerCase().includes(q),
    );
  }, [members, query]);

  function resetMessages() {
    setError("");
    setNotice("");
  }

  async function refreshMembers() {
    const response = await fetch(
      `/api/v1/platform/workspaces/${encodeURIComponent(selectedWorkspaceId)}/members`,
      { cache: "no-store" },
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Unable to refresh workspace members.");
    }

    setMembers(result.members);
    setInvitations(result.invitations);
  }

  async function sendInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetMessages();
    setLoading(true);

    try {
      const response = await fetch(
        `/api/v1/platform/workspaces/${encodeURIComponent(selectedWorkspaceId)}/invitations`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, role: inviteRole }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to send invitation.");
      }

      setEmail("");
      setNotice(`Invitation sent to ${email}.`);
      await refreshMembers();
      setTab("pending");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to send invitation.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function updateRole(member: Member, role: ManagedRole) {
    if (member.role === role) return;

    resetMessages();
    setBusyId(member.user.id);

    try {
      const response = await fetch(
        `/api/v1/platform/workspaces/${encodeURIComponent(selectedWorkspaceId)}/members/${encodeURIComponent(member.user.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to update member role.");
      }

      await refreshMembers();
      setNotice(`${displayName(member)} is now ${roleLabels[role]}.`);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to update member role.",
      );
    } finally {
      setBusyId("");
    }
  }

  async function removeMember(member: Member) {
    resetMessages();
    setBusyId(member.user.id);

    try {
      const response = await fetch(
        `/api/v1/platform/workspaces/${encodeURIComponent(selectedWorkspaceId)}/members/${encodeURIComponent(member.user.id)}`,
        { method: "DELETE" },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to remove member.");
      }

      await refreshMembers();
      setNotice(`${displayName(member)} no longer has access.`);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to remove member.",
      );
    } finally {
      setBusyId("");
      setConfirmId("");
    }
  }

  async function cancelInvitation(invitation: Invitation) {
    resetMessages();
    setBusyId(invitation.id);

    try {
      const response = await fetch(
        `/api/v1/platform/workspaces/${encodeURIComponent(selectedWorkspaceId)}/invitations/${encodeURIComponent(invitation.id)}`,
        { method: "DELETE" },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to cancel invitation.");
      }

      await refreshMembers();
      setNotice(`Invitation to ${invitation.email} canceled.`);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to cancel invitation.",
      );
    } finally {
      setBusyId("");
      setConfirmId("");
    }
  }

  function changeWorkspace(workspaceId: string) {
    router.push(`/dashboard/members?workspaceId=${encodeURIComponent(workspaceId)}`);
  }

  const tabBtn = (active: boolean) =>
    `relative inline-flex h-10 items-center gap-2 px-1 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 ${
      active
        ? "text-zinc-900 after:absolute after:inset-x-0 after:-bottom-3 after:h-0.5 after:rounded-full after:bg-violet-600 dark:text-white dark:after:bg-violet-400"
        : "text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
    }`;

  const countBadge =
    "rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-normal text-zinc-600 dark:bg-white/10 dark:text-zinc-400";

  return (
    <div className="space-y-6 text-zinc-900 dark:text-zinc-100">
      {/* Workspace bar */}
      <section
        className={`${panel} flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-base font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
          >
            {selectedWorkspace?.name.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-zinc-900 dark:text-white">
              {selectedWorkspace?.name}
            </h2>
            <p className="truncate text-sm text-zinc-500">
              {selectedWorkspace?.slug}
              <span className="ml-2">
                <RoleBadge role={actorRole} />
              </span>
            </p>
          </div>
        </div>

        {workspaces.length > 1 && (
          <div className="w-full sm:max-w-xs">
            <label htmlFor="workspace-selector" className="sr-only">
              Switch workspace
            </label>
            <select
              id="workspace-selector"
              value={selectedWorkspaceId}
              onChange={(event) => changeWorkspace(event.target.value)}
              className={`h-10 w-full px-3 text-sm ${selectField}`}
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      {(error || notice) && (
        <div
          role={error ? "alert" : "status"}
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            error
              ? "border-red-200 bg-red-50 text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"
              : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300"
          }`}
        >
          <span>{error || notice}</span>
          <button
            type="button"
            onClick={resetMessages}
            className="shrink-0 text-xs font-medium underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        {/* People */}
        <section className={`${panel} overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 pt-3 pb-3 dark:border-white/10">
            <div role="tablist" aria-label="Workspace people" className="flex gap-6">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "members"}
                onClick={() => setTab("members")}
                className={tabBtn(tab === "members")}
              >
                Members <span className={countBadge}>{members.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "pending"}
                onClick={() => setTab("pending")}
                className={tabBtn(tab === "pending")}
              >
                Pending invitations <span className={countBadge}>{invitations.length}</span>
              </button>
            </div>

            {tab === "members" && members.length > 5 && (
              <div className="w-full sm:w-56">
                <label htmlFor="member-search" className="sr-only">
                  Search members
                </label>
                <input
                  id="member-search"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by name or email"
                  className={`h-9 px-3 text-sm ${field}`}
                />
              </div>
            )}
          </div>

          {tab === "members" ? (
            filteredMembers.length === 0 ? (
              <p className={`p-8 text-center text-sm ${muted}`}>
                {members.length === 0
                  ? "No one has joined this workspace yet."
                  : `No members match "${query}".`}
              </p>
            ) : (
              <ul className="divide-y divide-zinc-200 dark:divide-white/10">
                {filteredMembers.map((member) => {
                  const isSelf = member.user.id === currentUserId;
                  const isOwner = member.role === "OWNER";
                  const canManageTarget =
                    !isSelf &&
                    !isOwner &&
                    (actorRole === "OWNER" || member.role !== "ADMIN");
                  const busy = busyId === member.user.id;
                  const confirming = confirmId === member.user.id;

                  return (
                    <li
                      key={member.id}
                      className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div
                          aria-hidden="true"
                          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
                        >
                          {displayName(member).charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {displayName(member)}
                            {isSelf && (
                              <span className="ml-2 rounded-md bg-zinc-100 px-1.5 py-0.5 text-xs font-normal text-zinc-600 dark:bg-white/10 dark:text-zinc-400">
                                You
                              </span>
                            )}
                          </p>
                          <p className="truncate text-xs text-zinc-500">
                            {member.user.email}
                            <span className="text-zinc-400 dark:text-zinc-600">
                              {" "}
                              &middot; Joined {formatDate(member.createdAt)}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                        {!canManageTarget ? (
                          <RoleBadge role={member.role} />
                        ) : confirming ? (
                          <>
                            <span className="text-xs text-zinc-600 dark:text-zinc-400">
                              Remove access?
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => removeMember(member)}
                              className={dangerSolidBtn}
                            >
                              {busy ? "Removing..." : "Remove"}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmId("")}
                              className={ghostBtn}
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <>
                            <select
                              aria-label={`Role for ${member.user.email}`}
                              value={member.role}
                              disabled={busy}
                              onChange={(event) =>
                                updateRole(member, event.target.value as ManagedRole)
                              }
                              className={`h-9 px-2 text-xs disabled:opacity-50 ${selectField}`}
                            >
                              {visibleRoles.map((role) => (
                                <option key={role} value={role}>
                                  {roleLabels[role]}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmId(member.user.id)}
                              className={dangerBtn}
                            >
                              Remove
                            </button>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          ) : invitations.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-zinc-900 dark:text-white">
                No pending invitations
              </p>
              <p className={`mt-1 text-sm ${muted}`}>
                Invitations you send will wait here until they are accepted.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-white/10">
              {invitations.map((invitation) => {
                const busy = busyId === invitation.id;
                const confirming = confirmId === invitation.id;

                return (
                  <li
                    key={invitation.id}
                    className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{invitation.email}</p>
                      <p className="mt-0.5 truncate text-xs text-zinc-500">
                        Invited by{" "}
                        {invitation.invitedBy.name || invitation.invitedBy.email}
                        <span className="text-zinc-400 dark:text-zinc-600">
                          {" "}
                          &middot; Expires {formatDate(invitation.expiresAt)}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <RoleBadge role={invitation.role} />
                      {confirming ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => cancelInvitation(invitation)}
                            className={dangerSolidBtn}
                          >
                            {busy ? "Canceling..." : "Cancel invitation"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmId("")}
                            className={ghostBtn}
                          >
                            Keep
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmId(invitation.id)}
                          className={dangerBtn}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Invite */}
        <aside className={`${panel} p-5 lg:sticky lg:top-6`}>
          <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">
            Invite a teammate
          </h2>
          <p className={`mt-1 text-sm ${muted}`}>
            They get an email with a link to join {selectedWorkspace?.name}.
          </p>

          <form onSubmit={sendInvitation} className="mt-5 space-y-4">
            <div>
              <label htmlFor="invite-email" className={label}>
                Email address
              </label>
              <input
                id="invite-email"
                type="email"
                required
                maxLength={320}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="teammate@example.com"
                className={`h-11 px-3 text-sm ${field}`}
              />
            </div>

            <div>
              <label htmlFor="invite-role" className={label}>
                Role
              </label>
              <select
                id="invite-role"
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as ManagedRole)}
                className={`h-11 w-full px-3 text-sm ${selectField}`}
              >
                {visibleRoles.map((role) => (
                  <option key={role} value={role}>
                    {roleLabels[role]}
                  </option>
                ))}
              </select>
              <p className="mt-2 text-xs text-zinc-500">{roleDescriptions[inviteRole]}</p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="h-11 w-full rounded-lg bg-violet-600 px-5 text-sm font-semibold text-white transition hover:bg-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Sending..." : "Send invitation"}
            </button>
          </form>

          <p className="mt-4 border-t border-zinc-200 pt-4 text-xs text-zinc-500 dark:border-white/10">
            Invitations expire after 7 days. The recipient must sign in with the email address you invite.
          </p>
        </aside>
      </div>
    </div>
  );
}