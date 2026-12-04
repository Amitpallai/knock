"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  LoaderCircle,
  Plus,
  RefreshCw,
  Trash2,
  Mail,
  X,
  Users,
} from "lucide-react";
import OrganizationSsoSettings from "./organization-sso-settings";

type Role = "OWNER" | "ADMIN" | "MEMBER";

type Organization = {
  id: string;
  name: string;
  slug: string;
  role: Role;
  createdAt?: string;
};

type Member = {
  id?: string;
  userId: string;
  role: Role;
  user?: {
    id?: string;
    email?: string | null;
    username?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  };
};

type OrganizationInvitation = {
  id: string;
  email: string;
  role: "ADMIN" | "MEMBER";
  status: "PENDING";
  expiresAt: string;
  createdAt: string;
  invitedBy?: {
    email?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  };
};

type Notice = { kind: "success" | "error"; text: string };

const inputClass =
  "mt-2 h-11 w-full rounded-lg border border-white/10 bg-[#11111b] px-3 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60";

const buttonClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-50";

const primaryClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50";

const dangerClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-50";

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function messageFrom(result: Record<string, unknown>, fallback: string) {
  return typeof result.error === "string" ? result.error : fallback;
}

function displayMember(member: Member) {
  const user = member.user;
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ");
  return name || user?.username || user?.email || member.userId;
}

export default function OrganizationSettings() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [activeOrganizationId, setActiveOrganizationId] = useState<
    string | null
  >(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [newName, setNewName] = useState("");
  const [editName, setEditName] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"ADMIN" | "MEMBER">("MEMBER");
  const [invitations, setInvitations] = useState<OrganizationInvitation[]>([]);
  const [newOwnerUserId, setNewOwnerUserId] = useState("");

  const selected = organizations.find((item) => item.id === selectedId) ?? null;
  const canManage = selected?.role === "OWNER" || selected?.role === "ADMIN";
  const isOwner = selected?.role === "OWNER";

  const loadOrganizations = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/v1/organizations", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const result = await readJson(response);
      if (!response.ok)
        throw new Error(messageFrom(result, "Unable to load organizations."));

      const items = Array.isArray(result.organizations)
        ? (result.organizations as Organization[])
        : [];

      setOrganizations(items);
      setActiveOrganizationId(
        typeof result.activeOrganizationId === "string"
          ? result.activeOrganizationId
          : null,
      );
      setSelectedId((current) =>
        items.some((item) => item.id === current)
          ? current
          : (items[0]?.id ?? ""),
      );
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to load organizations.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMembers = useCallback(async (organization: Organization) => {
    if (organization.role !== "OWNER" && organization.role !== "ADMIN") {
      setMembers([]);
      return;
    }

    try {
      const response = await fetch(
        `/api/v1/organizations/${encodeURIComponent(organization.id)}/members`,
        { cache: "no-store", credentials: "same-origin" },
      );
      const result = await readJson(response);
      if (!response.ok)
        throw new Error(messageFrom(result, "Unable to load members."));
      setMembers(
        Array.isArray(result.members) ? (result.members as Member[]) : [],
      );
    } catch (error) {
      setMembers([]);
      setNotice({
        kind: "error",
        text:
          error instanceof Error ? error.message : "Unable to load members.",
      });
    }
  }, []);

  useEffect(() => {
    void loadOrganizations();
  }, [loadOrganizations]);
  const loadInvitations = useCallback(async (organization: Organization) => {
    if (organization.role !== "OWNER" && organization.role !== "ADMIN") {
      setInvitations([]);
      return;
    }

    try {
      const response = await fetch(
        `/api/v1/organizations/${encodeURIComponent(organization.id)}/invitations`,
        { cache: "no-store", credentials: "same-origin" },
      );
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(messageFrom(result, "Unable to load invitations."));
      }
      setInvitations(
        Array.isArray(result.invitations)
          ? (result.invitations as OrganizationInvitation[])
          : [],
      );
    } catch (error) {
      setInvitations([]);
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to load invitations.",
      });
    }
  }, []);

  useEffect(() => {
    setMembers([]);
    setEditName(selected?.name ?? "");
    setEditSlug(selected?.slug ?? "");
    if (selected) {
      void loadMembers(selected);
      void loadInvitations(selected);
    } else {
      setInvitations([]);
    }
  }, [
    selectedId,
    selected?.name,
    selected?.slug,
    selected?.role,
    loadMembers,
    loadInvitations,
  ]);

  async function request(
    url: string,
    method: "POST" | "PATCH" | "DELETE",
    body?: Record<string, unknown>,
  ) {
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      ...(body
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
    const result = await readJson(response);
    if (!response.ok)
      throw new Error(messageFrom(result, "The organization request failed."));
    return result;
  }

  async function changeActiveOrganization(organizationId: string | null) {
    setWorking(true);
    setNotice(null);

    try {
      const result = await request("/api/v1/organizations/active", "POST", {
        organizationId,
      });

      setActiveOrganizationId(
        typeof result.activeOrganizationId === "string"
          ? result.activeOrganizationId
          : null,
      );

      setNotice({
        kind: "success",
        text: organizationId
          ? "Active organization updated for this session."
          : "Active organization cleared for this session.",
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to update the active organization.",
      });
    } finally {
      setWorking(false);
    }
  }
  async function createOrganization(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newName.trim().length < 2) return;
    setWorking(true);
    setNotice(null);
    try {
      const result = await request("/api/v1/organizations", "POST", {
        name: newName.trim(),
      });
      const created = result.organization as Organization | undefined;
      setNewName("");
      await loadOrganizations();
      if (created?.id) setSelectedId(created.id);
      setNotice({ kind: "success", text: "Organization created." });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to create organization.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function saveOrganization(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setWorking(true);
    setNotice(null);
    try {
      await request(
        `/api/v1/organizations/${encodeURIComponent(selected.id)}`,
        "PATCH",
        { name: editName.trim(), slug: editSlug.trim() },
      );
      await loadOrganizations();
      setNotice({ kind: "success", text: "Organization details updated." });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to update organization.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function deleteOrganization() {
    if (!selected || !isOwner) return;
    if (
      !window.confirm(
        `Permanently delete "${selected.name}" and its memberships?`,
      )
    )
      return;
    setWorking(true);
    setNotice(null);
    try {
      await request(
        `/api/v1/organizations/${encodeURIComponent(selected.id)}`,
        "DELETE",
      );
      setSelectedId("");
      await loadOrganizations();
      setNotice({ kind: "success", text: "Organization deleted." });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to delete organization.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function inviteMember(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !canManage || !inviteEmail.trim()) return;

    setWorking(true);
    setNotice(null);

    try {
      await request(
        `/api/v1/organizations/${encodeURIComponent(selected.id)}/invitations`,
        "POST",
        { email: inviteEmail.trim(), role: inviteRole },
      );

      setInviteEmail("");
      await loadInvitations(selected);
      setNotice({
        kind: "success",
        text: "Invitation email sent successfully.",
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error ? error.message : "Unable to send invitation.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function cancelInvitation(invitation: OrganizationInvitation) {
    if (!selected || !canManage) return;
    if (!window.confirm(`Cancel the invitation sent to ${invitation.email}?`))
      return;

    setWorking(true);
    setNotice(null);

    try {
      await request(
        `/api/v1/organizations/${encodeURIComponent(selected.id)}/invitations/${encodeURIComponent(invitation.id)}`,
        "DELETE",
      );
      await loadInvitations(selected);
      setNotice({ kind: "success", text: "Invitation canceled." });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to cancel invitation.",
      });
    } finally {
      setWorking(false);
    }
  }
  async function transferOwnership() {
    if (!selected || !isOwner || !newOwnerUserId) return;

    const target = members.find(
      (member) => member.userId === newOwnerUserId && member.role !== "OWNER",
    );

    if (!target) {
      setNotice({ kind: "error", text: "Select a valid organization member." });
      return;
    }

    if (
      !window.confirm(
        `Transfer ownership of "${selected.name}" to ${displayMember(target)}? You will become an admin and lose owner privileges.`,
      )
    ) {
      return;
    }

    setWorking(true);
    setNotice(null);

    try {
      await request(
        `/api/v1/organizations/${encodeURIComponent(selected.id)}/ownership/transfer`,
        "POST",
        { newOwnerUserId: target.userId },
      );

      setNewOwnerUserId("");
      await loadOrganizations();

      const refreshedOrganization: Organization = {
        ...selected,
        role: "ADMIN",
      };

      await loadMembers(refreshedOrganization);
      await loadInvitations(refreshedOrganization);

      setNotice({
        kind: "success",
        text: `Ownership transferred to ${displayMember(target)}. Your role is now ADMIN.`,
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to transfer ownership.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function changeRole(member: Member, role: "ADMIN" | "MEMBER") {
    if (!selected || !canManage || member.role === "OWNER") return;
    setWorking(true);
    setNotice(null);
    try {
      await request(
        `/api/v1/organizations/${encodeURIComponent(selected.id)}/members/${encodeURIComponent(member.userId)}`,
        "PATCH",
        { role },
      );
      await loadMembers(selected);
      setNotice({ kind: "success", text: "Member role updated." });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to update member role.",
      });
    } finally {
      setWorking(false);
    }
  }

  async function removeMember(member: Member) {
    if (!selected || !canManage || member.role === "OWNER") return;
    if (
      !window.confirm(`Remove ${displayMember(member)} from this organization?`)
    )
      return;
    setWorking(true);
    setNotice(null);
    try {
      await request(
        `/api/v1/organizations/${encodeURIComponent(selected.id)}/members/${encodeURIComponent(member.userId)}`,
        "DELETE",
      );
      await loadMembers(selected);
      setNotice({ kind: "success", text: "Member removed." });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error ? error.message : "Unable to remove member.",
      });
    } finally {
      setWorking(false);
    }
  }

  return (
    <section id="organizations" className="scroll-mt-6">
      <div className="mb-5">
        <p className="text-xs font-semibold tracking-[0.16em] text-violet-400">
          TEAM MANAGEMENT
        </p>
        <h2 className="mt-2 text-xl font-semibold tracking-tight text-white">
          Organizations
        </h2>
        <p className="mt-1 text-sm leading-6 text-zinc-400">
          Manage your organizations, membership, and team roles.
        </p>
      </div>

      {notice && (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`mb-4 rounded-xl border p-3 text-sm ${
            notice.kind === "error"
              ? "border-red-500/25 bg-red-500/[0.07] text-red-200"
              : "border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-200"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="rounded-2xl border border-white/10 bg-white/3 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
            <Building2 className="size-4 text-violet-300" />
            Your organizations
          </div>
          <button
            type="button"
            className={buttonClass}
            onClick={() => void loadOrganizations()}
            disabled={loading || working}
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {loading ? (
          <p className="mt-5 flex items-center gap-2 text-sm text-zinc-400">
            <LoaderCircle className="size-4 animate-spin" /> Loading
            organizations...
          </p>
        ) : (
          <>
            {organizations.length > 0 && (
              <label className="mt-4 block text-sm text-zinc-300">
                Select organization
                <select
                  className={inputClass}
                  value={selectedId}
                  onChange={(event) => setSelectedId(event.target.value)}
                  disabled={working}
                >
                  {organizations.map((organization) => (
                    <option key={organization.id} value={organization.id}>
                      {organization.name} ({organization.role})
                    </option>
                  ))}
                </select>
              </label>
            )}

            {selected && (
              <div className="mt-4 rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">
                      Active organization
                    </p>
                    <p className="mt-1 text-xs text-zinc-400">
                      {activeOrganizationId === selected.id
                        ? `${selected.name} is active for this session.`
                        : activeOrganizationId
                          ? `Another organization is active for this session.`
                          : "No organization is currently active for this session."}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {activeOrganizationId !== selected.id && (
                      <button
                        type="button"
                        className={primaryClass}
                        onClick={() =>
                          void changeActiveOrganization(selected.id)
                        }
                        disabled={working}
                      >
                        Make active
                      </button>
                    )}
                    {activeOrganizationId === selected.id && (
                      <button
                        type="button"
                        className={buttonClass}
                        onClick={() => void changeActiveOrganization(null)}
                        disabled={working}
                      >
                        Clear active organization
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {organizations.length === 0 && (
              <p className="mt-4 rounded-xl border border-white/10 bg-black/20 p-4 text-sm text-zinc-400">
                You do not belong to any organizations yet. Create one below to
                get started.
              </p>
            )}
          </>
        )}

        <form
          onSubmit={createOrganization}
          className="mt-5 border-t border-white/10 pt-5"
        >
          <label className="block text-sm font-medium text-zinc-300">
            Create an organization
            <input
              className={inputClass}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              minLength={2}
              maxLength={80}
              required
              disabled={working}
              placeholder="Organization name"
            />
          </label>
          <button
            className={`${primaryClass} mt-3`}
            type="submit"
            disabled={working || newName.trim().length < 2}
          >
            {working ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Plus className="size-4" />
            )}
            Create organization
          </button>
        </form>
      </div>

      {selected && (
        <div className="mt-4 space-y-4">
          <div className="rounded-2xl border border-white/10 bg-white/3 p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-semibold text-white">Organization details</h3>
              <span className="rounded-full border border-violet-500/20 bg-violet-500/10 px-3 py-1 text-xs text-violet-200">
                Your role: {selected.role}
              </span>
            </div>

            {canManage ? (
              <form onSubmit={saveOrganization} className="mt-4 space-y-4">
                <label className="block text-sm text-zinc-300">
                  Name
                  <input
                    className={inputClass}
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    minLength={2}
                    maxLength={80}
                    required
                    disabled={working}
                  />
                </label>
                <label className="block text-sm text-zinc-300">
                  Slug
                  <input
                    className={inputClass}
                    value={editSlug}
                    onChange={(event) => setEditSlug(event.target.value)}
                    minLength={2}
                    maxLength={80}
                    pattern="[A-Za-z0-9-]+"
                    required
                    disabled={working}
                  />
                </label>
                <button
                  className={primaryClass}
                  type="submit"
                  disabled={working || !editName.trim() || !editSlug.trim()}
                >
                  {working && <LoaderCircle className="size-4 animate-spin" />}
                  Save organization
                </button>
              </form>
            ) : (
              <div className="mt-4 text-sm text-zinc-300">
                <p>{selected.name}</p>
                <p className="mt-1 text-zinc-500">/{selected.slug}</p>
                <p className="mt-3 text-xs text-zinc-500">
                  Only organization owners and admins can edit details.
                </p>
              </div>
            )}

            {isOwner && (
              <div className="mt-5 border-t border-red-500/15 pt-4">
                <button
                  type="button"
                  className={dangerClass}
                  onClick={() => void deleteOrganization()}
                  disabled={working}
                >
                  <Trash2 className="size-4" /> Delete organization
                </button>
                <p className="mt-2 text-xs text-zinc-500">
                  This permanently deletes the organization and its memberships.
                </p>
              </div>
            )}
          </div>

          {canManage && (
            <div className="rounded-2xl border border-white/10 bg-white/3 p-5 sm:p-6">
              <h3 className="flex items-center gap-2 font-semibold text-white">
                <Users className="size-4 text-violet-300" /> Members
              </h3>

              <form
                onSubmit={inviteMember}
                className="mt-4 grid gap-3 sm:grid-cols-[1fr_150px_auto] sm:items-end"
              >
                <label className="block text-sm text-zinc-300">
                  Invite by email
                  <input
                    className={inputClass}
                    type="email"
                    value={inviteEmail}
                    onChange={(event) => setInviteEmail(event.target.value)}
                    maxLength={320}
                    required
                    disabled={working}
                    placeholder="teammate@example.com"
                  />
                </label>
                <label className="block text-sm text-zinc-300">
                  Role
                  <select
                    className={inputClass}
                    value={inviteRole}
                    onChange={(event) =>
                      setInviteRole(event.target.value as "ADMIN" | "MEMBER")
                    }
                    disabled={working}
                  >
                    <option value="MEMBER">Member</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </label>
                <button
                  className={primaryClass}
                  type="submit"
                  disabled={working || !inviteEmail.trim()}
                >
                  {working ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Mail className="size-4" />
                  )}
                  Send invitation
                </button>
              </form>

              <div className="mt-5 border-t border-white/10 pt-5">
                <h4 className="text-sm font-semibold text-zinc-200">
                  Pending invitations ({invitations.length})
                </h4>

                {invitations.length === 0 ? (
                  <p className="mt-3 text-sm text-zinc-500">
                    No pending invitations.
                  </p>
                ) : (
                  <div className="mt-3 divide-y divide-white/10">
                    {invitations.map((invitation) => (
                      <div
                        key={invitation.id}
                        className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="break-all text-sm font-medium text-zinc-200">
                            {invitation.email}
                          </p>
                          <p className="mt-1 text-xs text-zinc-500">
                            {invitation.role} · Expires{" "}
                            {new Date(
                              invitation.expiresAt,
                            ).toLocaleDateString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          className={dangerClass}
                          onClick={() => void cancelInvitation(invitation)}
                          disabled={working}
                        >
                          <X className="size-3.5" /> Cancel invitation
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {isOwner && (
                <div className="mt-5 rounded-xl border border-amber-500/20 bg-amber-500/4 p-4">
                  <h4 className="text-sm font-semibold text-amber-200">
                    Transfer organization ownership
                  </h4>
                  <p className="mt-1 text-xs text-zinc-400">
                    The selected member becomes the owner. Your role changes to
                    ADMIN. This action cannot be undone from this screen.
                  </p>

                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <select
                      aria-label="New organization owner"
                      className="h-10 min-w-0 flex-1 rounded-lg border border-white/10 bg-[#11111b] px-3 text-sm text-white"
                      value={newOwnerUserId}
                      onChange={(event) =>
                        setNewOwnerUserId(event.target.value)
                      }
                      disabled={working}
                    >
                      <option value="">Select an organization member</option>
                      {members
                        .filter((member) => member.role !== "OWNER")
                        .map((member) => (
                          <option key={member.userId} value={member.userId}>
                            {displayMember(member)} ({member.role})
                          </option>
                        ))}
                    </select>

                    <button
                      type="button"
                      className={dangerClass}
                      onClick={() => void transferOwnership()}
                      disabled={working || !newOwnerUserId}
                    >
                      Transfer ownership
                    </button>
                  </div>
                </div>
              )}

              <div className="mt-5 divide-y divide-white/10 border-t border-white/10">
                {members.length === 0 ? (
                  <p className="py-5 text-sm text-zinc-400">
                    No members found, or the member list has not loaded.
                  </p>
                ) : (
                  members.map((member) => (
                    <div
                      key={member.userId}
                      className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="break-all text-sm font-medium text-zinc-200">
                          {displayMember(member)}
                        </p>
                        {member.user?.email && (
                          <p className="mt-1 break-all text-xs text-zinc-500">
                            {member.user.email}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-zinc-500">
                          User ID: {member.userId}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {member.role === "OWNER" ? (
                          <span className="rounded-full border border-amber-500/20 bg-amber-500/10 px-3 py-1 text-xs text-amber-200">
                            Owner
                          </span>
                        ) : (
                          <>
                            <select
                              aria-label={`Role for ${displayMember(member)}`}
                              className="h-9 rounded-lg border border-white/10 bg-[#11111b] px-2 text-xs text-white"
                              value={member.role}
                              onChange={(event) =>
                                void changeRole(
                                  member,
                                  event.target.value as "ADMIN" | "MEMBER",
                                )
                              }
                              disabled={working}
                            >
                              <option value="MEMBER">Member</option>
                              <option value="ADMIN">Admin</option>
                            </select>
                            <button
                              type="button"
                              className={dangerClass}
                              onClick={() => void removeMember(member)}
                              disabled={working}
                            >
                              <Trash2 className="size-3.5" /> Remove
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {canManage && (
            <OrganizationSsoSettings
              key={selected.id}
              organizationId={selected.id}
            />
          )}
        </div>
      )}
    </section>
  );
}
