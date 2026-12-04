"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  defaultKnockLabels,
  type KnockComponentLabels,
} from "./account-components";

export interface KnockOrganization {
  id: string;
  name: string;
  slug: string;
  role?: string;
  memberCount?: number;
}

export interface KnockOrganizationMember {
  userId: string;
  email: string | null;
  name?: string | null;
  role: string;
  customRoleId?: string | null;
}

export interface KnockOrganizationRole {
  id: string;
  name: string;
  key: string;
  permissions: string[];
}

export interface KnockOrganizationInvitation {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  customRole?: { id: string; name: string } | null;
}

export interface KnockOrganizationPolicies {
  domainAutoJoinEnabled: boolean;
  domainInvitationPolicy: "ANY_EMAIL" | "VERIFIED_DOMAINS_ONLY";
  requireVerifiedEmail: boolean;
  requireMfa: boolean;
  sessionMaxLifetimeSeconds: number | null;
  sessionIdleTimeoutSeconds: number | null;
}

export interface KnockOrganizationDomain {
  id: string;
  normalizedDomain: string;
  verifiedAt: string | null;
  createdAt: string;
}

export interface KnockOrganizationAuditEvent {
  id: string;
  actorUserId: string | null;
  action: string;
  metadata: unknown;
  createdAt: string;
}

function componentClass(base: string, custom?: string): string {
  return [base, custom].filter(Boolean).join(" ");
}

function OrganizationRoleEditor({
  role,
  permissionOptions,
  onUpdate,
}: {
  role: KnockOrganizationRole;
  permissionOptions: readonly string[];
  onUpdate: (
    roleId: string,
    name: string,
    permissions: string[],
  ) => void | Promise<void>;
}) {
  const [name, setName] = useState(role.name);
  const [permissions, setPermissions] = useState(role.permissions);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      await onUpdate(role.id, name.trim(), permissions);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The role could not be updated.",
      );
    }
  }

  return (
    <details>
      <summary>Edit role</summary>
      <form
        className="knock-organization__form"
        onSubmit={(event) => void save(event)}
      >
        <label>
          Role name
          <input
            required
            minLength={2}
            maxLength={50}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <fieldset>
          <legend>Permissions</legend>
          {permissionOptions.map((permission) => (
            <label key={permission}>
              <input
                type="checkbox"
                checked={permissions.includes(permission)}
                onChange={(event) =>
                  setPermissions((current) =>
                    event.target.checked
                      ? [...current, permission]
                      : current.filter((value) => value !== permission),
                  )
                }
              />
              {permission}
            </label>
          ))}
        </fieldset>
        <button type="submit">Save role</button>
        {error ? <p role="alert">{error}</p> : null}
      </form>
    </details>
  );
}

export function OrganizationSwitcher({
  organizations,
  activeOrganizationId,
  onOrganizationChange,
  className,
  labels,
}: {
  organizations: KnockOrganization[];
  activeOrganizationId: string | null;
  onOrganizationChange: (organizationId: string | null) => void;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const text = { ...defaultKnockLabels, ...labels };
  return (
    <label
      className={componentClass("knock-organization__switcher", className)}
    >
      <span className="knock-sr-only">{text.activeOrganization}</span>
      <select
        className="knock-organization__select"
        aria-label={text.activeOrganization}
        value={activeOrganizationId ?? ""}
        onChange={(event) =>
          onOrganizationChange(event.target.value || null)
        }
      >
        <option value="">{text.personalAccount}</option>
        {organizations.map((organization) => (
          <option key={organization.id} value={organization.id}>
            {organization.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function OrganizationProfile({
  organization,
  className,
  labels,
}: {
  organization: KnockOrganization;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const text = { ...defaultKnockLabels, ...labels };
  return (
    <section
      className={componentClass("knock-organization__profile", className)}
      aria-label={`${organization.name} ${text.organizationProfile}`}
    >
      <h2 className="knock-organization__title">{organization.name}</h2>
      <p className="knock-organization__muted">@{organization.slug}</p>
      {organization.memberCount !== undefined ? (
        <p className="knock-organization__muted">
          {organization.memberCount}{" "}
          {organization.memberCount === 1 ? text.member : text.members}
        </p>
      ) : null}
    </section>
  );
}

export function OrganizationList({
  organizations,
  activeOrganizationId,
  onSelect,
  className,
  labels,
}: {
  organizations: KnockOrganization[];
  activeOrganizationId?: string | null;
  onSelect?: (organization: KnockOrganization) => void;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const text = { ...defaultKnockLabels, ...labels };
  if (organizations.length === 0) {
    return (
      <p className={componentClass("knock-organization__muted", className)}>
        {text.noOrganizations}
      </p>
    );
  }

  return (
    <ul
      className={componentClass("knock-organization__list", className)}
      aria-label={text.organizations}
    >
      {organizations.map((organization) => (
        <li key={organization.id}>
          {onSelect ? (
            <button
              type="button"
              aria-current={
                organization.id === activeOrganizationId ? "true" : undefined
              }
              onClick={() => onSelect(organization)}
            >
              {organization.name}
            </button>
          ) : (
            <span>{organization.name}</span>
          )}
          {organization.role ? <span> · {organization.role}</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function OrganizationMembers({
  members,
  roles = [],
  canManage = false,
  onAssignRole,
  onRemove,
  className,
}: {
  members: KnockOrganizationMember[];
  roles?: KnockOrganizationRole[];
  canManage?: boolean;
  onAssignRole?: (memberUserId: string, customRoleId: string | null) => void;
  onRemove?: (memberUserId: string) => void;
  className?: string;
}) {
  return (
    <section
      className={componentClass("knock-organization", className)}
      aria-label="Organization members"
    >
      <ul className="knock-organization__list">
        {members.map((member) => (
          <li key={member.userId}>
            <span>{member.name || member.email || member.userId}</span>
            <span> · {member.role}</span>
            {canManage && member.role === "MEMBER" && onAssignRole ? (
              <label>
                <span className="knock-sr-only">Custom role</span>
                <select
                  aria-label={`Custom role for ${member.email || member.userId}`}
                  value={member.customRoleId ?? ""}
                  onChange={(event) =>
                    onAssignRole(member.userId, event.target.value || null)
                  }
                >
                  <option value="">Default member</option>
                  {roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {canManage && member.role !== "OWNER" && onRemove ? (
              <button type="button" onClick={() => onRemove(member.userId)}>
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function OrganizationInvitations({
  invitations,
  roles = [],
  canManage = false,
  onInvite,
  onCancel,
  className,
}: {
  invitations: KnockOrganizationInvitation[];
  roles?: KnockOrganizationRole[];
  canManage?: boolean;
  onInvite?: (
    email: string,
    customRoleId: string | null,
  ) => void | Promise<void>;
  onCancel?: (invitationId: string) => void;
  className?: string;
}) {
  const [email, setEmail] = useState("");
  const [customRoleId, setCustomRoleId] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onInvite || submitting) return;
    setError("");
    setSubmitting(true);

    try {
      await onInvite(email.trim(), customRoleId || null);
      setEmail("");
      setCustomRoleId("");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The invitation could not be sent.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      className={componentClass("knock-organization", className)}
      aria-label="Organization invitations"
    >
      {canManage && onInvite ? (
        <form
          className="knock-organization__form"
          onSubmit={(event) => void submit(event)}
        >
          <label>
            Invite by email
            <input
              type="email"
              required
              maxLength={320}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Role
            <select
              value={customRoleId}
              onChange={(event) => setCustomRoleId(event.target.value)}
            >
              <option value="">Member</option>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={submitting}>
            {submitting ? "Sending..." : "Send invitation"}
          </button>
          {error ? <p role="alert">{error}</p> : null}
        </form>
      ) : null}
      <ul className="knock-organization__list">
        {invitations.map((invitation) => (
          <li key={invitation.id}>
            <span>{invitation.email}</span>
            <span> · {invitation.customRole?.name ?? invitation.role}</span>
            {canManage && onCancel ? (
              <button
                type="button"
                onClick={() => onCancel(invitation.id)}
              >
                Cancel
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function OrganizationRoleManager({
  roles,
  permissionOptions,
  canManage = false,
  onCreate,
  onUpdate,
  onDelete,
  className,
}: {
  roles: KnockOrganizationRole[];
  permissionOptions: readonly string[];
  canManage?: boolean;
  onCreate?: (name: string, permissions: string[]) => void | Promise<void>;
  onUpdate?: (
    roleId: string,
    name: string,
    permissions: string[],
  ) => void | Promise<void>;
  onDelete?: (roleId: string) => void;
  className?: string;
}) {
  const [name, setName] = useState("");
  const [permissions, setPermissions] = useState<string[]>([]);
  const [error, setError] = useState("");

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onCreate) return;
    setError("");
    try {
      await onCreate(name.trim(), permissions);
      setName("");
      setPermissions([]);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The role could not be created.",
      );
    }
  }

  return (
    <section
      className={componentClass("knock-organization", className)}
      aria-label="Organization roles"
    >
      {canManage && onCreate ? (
        <form
          className="knock-organization__form"
          onSubmit={(event) => void create(event)}
        >
          <label>
            Role name
            <input
              required
              minLength={2}
              maxLength={50}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <fieldset>
            <legend>Permissions</legend>
            {permissionOptions.map((permission) => (
              <label key={permission}>
                <input
                  type="checkbox"
                  checked={permissions.includes(permission)}
                  onChange={(event) =>
                    setPermissions((current) =>
                      event.target.checked
                        ? [...current, permission]
                        : current.filter((value) => value !== permission),
                    )
                  }
                />
                {permission}
              </label>
            ))}
          </fieldset>
          <button type="submit">Create role</button>
          {error ? <p role="alert">{error}</p> : null}
        </form>
      ) : null}
      <ul className="knock-organization__list">
        {roles.map((role) => (
          <li key={role.id}>
            <strong>{role.name}</strong>
            <span> · {role.permissions.join(", ")}</span>
            {canManage && onUpdate ? (
              <OrganizationRoleEditor
                role={role}
                permissionOptions={permissionOptions}
                onUpdate={onUpdate}
              />
            ) : null}
            {canManage && onDelete ? (
              <button type="button" onClick={() => onDelete(role.id)}>
                Delete
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function OrganizationSecuritySettings({
  policies,
  canManage = false,
  onSave,
  className,
}: {
  policies: KnockOrganizationPolicies;
  canManage?: boolean;
  onSave?: (
    policies: KnockOrganizationPolicies,
  ) => void | Promise<void>;
  className?: string;
}) {
  const [draft, setDraft] = useState(policies);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(policies);
  }, [
    policies.domainAutoJoinEnabled,
    policies.domainInvitationPolicy,
    policies.requireVerifiedEmail,
    policies.requireMfa,
    policies.sessionMaxLifetimeSeconds,
    policies.sessionIdleTimeoutSeconds,
  ]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onSave || saving) return;
    setError("");
    setSaving(true);
    try {
      await onSave(draft);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Organization policies could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className={componentClass("knock-organization__form", className)}
      aria-label="Organization security policies"
      onSubmit={(event) => void submit(event)}
    >
      <label>
        <input
          type="checkbox"
          checked={draft.domainAutoJoinEnabled}
          disabled={!canManage}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              domainAutoJoinEnabled: event.target.checked,
            }))
          }
        />
        Automatically add users with verified email on verified organization domains
      </label>
      <label>
        Invitation domain policy
        <select
          disabled={!canManage}
          value={draft.domainInvitationPolicy}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              domainInvitationPolicy:
                event.target.value === "VERIFIED_DOMAINS_ONLY"
                  ? "VERIFIED_DOMAINS_ONLY"
                  : "ANY_EMAIL",
            }))
          }
        >
          <option value="ANY_EMAIL">Allow any email address</option>
          <option value="VERIFIED_DOMAINS_ONLY">Verified domains only</option>
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={draft.requireVerifiedEmail}
          disabled={!canManage}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              requireVerifiedEmail: event.target.checked,
            }))
          }
        />
        Require verified email for organization sessions
      </label>
      <label>
        <input
          type="checkbox"
          checked={draft.requireMfa}
          disabled={!canManage}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              requireMfa: event.target.checked,
            }))
          }
        />
        Require authenticator-app MFA for organization sessions
      </label>
      <label>
        Maximum session lifetime (seconds; blank keeps the environment default)
        <input
          type="number"
          min={60}
          max={60 * 60 * 24 * 90}
          value={draft.sessionMaxLifetimeSeconds ?? ""}
          disabled={!canManage}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              sessionMaxLifetimeSeconds: event.target.value
                ? Number(event.target.value)
                : null,
            }))
          }
        />
      </label>
      <label>
        Session idle timeout (seconds; blank keeps the environment default)
        <input
          type="number"
          min={60}
          max={60 * 60 * 24 * 90}
          value={draft.sessionIdleTimeoutSeconds ?? ""}
          disabled={!canManage}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              sessionIdleTimeoutSeconds: event.target.value
                ? Number(event.target.value)
                : null,
            }))
          }
        />
      </label>
      {canManage && onSave ? (
        <button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save policies"}
        </button>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

export function OrganizationDomainManager({
  domains,
  canManage = false,
  onAdd,
  onVerify,
  onRemove,
  className,
}: {
  domains: KnockOrganizationDomain[];
  canManage?: boolean;
  onAdd?: (domain: string) => void | Promise<void>;
  onVerify?: (domainId: string) => void | Promise<void>;
  onRemove?: (domainId: string) => void | Promise<void>;
  className?: string;
}) {
  const [domain, setDomain] = useState("");
  const [busyId, setBusyId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onAdd || submitting) return;
    setError("");
    setSubmitting(true);

    try {
      await onAdd(domain.trim());
      setDomain("");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The organization domain could not be added.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function runDomainAction(
    domainId: string,
    action: (id: string) => void | Promise<void>,
  ) {
    if (busyId) return;
    setError("");
    setBusyId(domainId);
    try {
      await action(domainId);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The organization domain could not be updated.",
      );
    } finally {
      setBusyId("");
    }
  }

  return (
    <section
      className={componentClass("knock-organization", className)}
      aria-label="Organization domains"
    >
      {canManage && onAdd ? (
        <form
          className="knock-organization__form"
          onSubmit={(event) => void add(event)}
        >
          <label>
            Add an organization email domain
            <input
              type="text"
              required
              maxLength={253}
              autoComplete="url"
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="example.com"
            />
          </label>
          <button type="submit" disabled={submitting}>
            {submitting ? "Adding..." : "Add domain"}
          </button>
        </form>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {domains.length === 0 ? (
        <p className="knock-organization__muted">
          No organization domains have been added.
        </p>
      ) : (
        <ul className="knock-organization__list">
          {domains.map((item) => (
            <li key={item.id}>
              <span>{item.normalizedDomain}</span>
              <span>
                {item.verifiedAt
                  ? `Verified ${new Date(item.verifiedAt).toLocaleDateString()}`
                  : "Verification required"}
              </span>
              {canManage && !item.verifiedAt && onVerify ? (
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() =>
                    void runDomainAction(item.id, onVerify)
                  }
                >
                  {busyId === item.id ? "Checking..." : "Verify"}
                </button>
              ) : null}
              {canManage && onRemove ? (
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() =>
                    void runDomainAction(item.id, onRemove)
                  }
                >
                  {busyId === item.id ? "Working..." : "Remove"}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function OrganizationAuditHistory({
  events,
  className,
}: {
  events: KnockOrganizationAuditEvent[];
  className?: string;
}) {
  function exportEvents() {
    const escapeCell = (value: string) => {
      const safeValue = /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
      return `"${safeValue.replace(/"/g, '""')}"`;
    };
    const rows = [
      ["id", "createdAt", "actorUserId", "action", "metadata"],
      ...events.map((event) => [
        event.id,
        event.createdAt,
        event.actorUserId ?? "",
        event.action,
        JSON.stringify(event.metadata ?? {}),
      ]),
    ];
    const blob = new Blob(
      [rows.map((row) => row.map(escapeCell).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "organization-audit.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section
      className={componentClass("knock-organization", className)}
      aria-label="Organization audit history"
    >
      <button
        type="button"
        className="knock-organization__button"
        onClick={exportEvents}
        disabled={events.length === 0}
      >
        Export CSV
      </button>
      {events.length === 0 ? (
        <p className="knock-organization__muted">
          No organization activity has been recorded.
        </p>
      ) : (
        <ol className="knock-organization__list">
          {events.map((event) => (
            <li key={event.id}>
              <strong>{event.action}</strong>
              <span>
                {event.actorUserId
                  ? ` · Actor ${event.actorUserId}`
                  : " · Automated action"}
              </span>
              <time dateTime={event.createdAt}>
                {new Date(event.createdAt).toLocaleString()}
              </time>
              {event.metadata !== null &&
              event.metadata !== undefined &&
              typeof event.metadata === "object" ? (
                <pre>{JSON.stringify(event.metadata, null, 2)}</pre>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
