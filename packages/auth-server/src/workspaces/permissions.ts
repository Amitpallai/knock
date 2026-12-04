export type WorkspaceRole =
  | "OWNER"
  | "ADMIN"
  | "DEVELOPER"
  | "BILLING"
  | "VIEWER";

export type WorkspacePermission =
  | "applications.create"
  | "applications.update"
  | "applications.delete"
  | "domains.manage"
  | "api_keys.manage"
  | "service_accounts.manage"
  | "signing_keys.manage"
  | "webhooks.manage"
  | "members.manage"
  | "users.read"
  | "users.manage"
  | "users.impersonate"
  | "organizations.read"
  | "analytics.read"
  | "analytics.manage"
  | "security.manage"
  | "billing.manage";

const ROLE_PERMISSIONS: Record<
  WorkspacePermission,
  readonly WorkspaceRole[]
> = {
  "applications.create": ["OWNER", "ADMIN", "DEVELOPER"],
  "applications.update": ["OWNER", "ADMIN", "DEVELOPER"],
  "applications.delete": ["OWNER"],
  "domains.manage": ["OWNER", "ADMIN", "DEVELOPER"],
  "api_keys.manage": ["OWNER", "ADMIN", "DEVELOPER"],
  "service_accounts.manage": ["OWNER", "ADMIN", "DEVELOPER"],
  "signing_keys.manage": ["OWNER", "ADMIN", "DEVELOPER"],
  "webhooks.manage": ["OWNER", "ADMIN", "DEVELOPER"],
  "members.manage": ["OWNER", "ADMIN"],
  "users.read": ["OWNER", "ADMIN"],
  "users.manage": ["OWNER", "ADMIN"],
  "users.impersonate": ["OWNER"],
  "organizations.read": ["OWNER", "ADMIN"],
  "analytics.read": ["OWNER", "ADMIN", "DEVELOPER"],
  "analytics.manage": ["OWNER", "ADMIN"],
  "security.manage": ["OWNER", "ADMIN"],
  "billing.manage": ["OWNER", "ADMIN", "BILLING"],
};

/**
 * Returns false for unknown or invalid roles.
 * Call this from the service layer, never as a replacement
 * for verifying workspace membership.
 */
export function hasWorkspacePermission(
  role: string,
  permission: WorkspacePermission,
): boolean {
  return ROLE_PERMISSIONS[permission].includes(role as WorkspaceRole);
}

export function getWorkspacePermissions(
  role: string,
): WorkspacePermission[] {
  return (Object.keys(ROLE_PERMISSIONS) as WorkspacePermission[])
    .filter((permission) => hasWorkspacePermission(role, permission));
}
