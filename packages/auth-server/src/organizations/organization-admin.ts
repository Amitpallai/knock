import { prisma } from "database";

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export const ORGANIZATION_PERMISSIONS = [
  "members.read",
  "members.manage",
  "invitations.manage",
  "roles.manage",
  "domains.manage",
  "security.manage",
  "audit.read",
] as const;

export type OrganizationPermission =
  (typeof ORGANIZATION_PERMISSIONS)[number];

const PERMISSION_SET = new Set<string>(ORGANIZATION_PERMISSIONS);
const MAX_SESSION_SECONDS = 60 * 60 * 24 * 90;

export class OrganizationAdminError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "ROLE_IN_USE"
      | "ROLE_CONFLICT",
  ) {
    super(message);
    this.name = "OrganizationAdminError";
  }
}

function requiredId(value: string, label: string): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > 128
  ) {
    throw new OrganizationAdminError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }

  return value.trim();
}

function normalizeRoleName(value: string): string {
  const name = typeof value === "string" ? value.trim() : "";

  if (name.length < 2 || name.length > 50) {
    throw new OrganizationAdminError(
      "Role names must contain between 2 and 50 characters.",
      "INVALID_INPUT",
    );
  }

  return name;
}

function roleKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);
}

function normalizePermissions(value: unknown): OrganizationPermission[] {
  if (!Array.isArray(value) || value.length > ORGANIZATION_PERMISSIONS.length) {
    throw new OrganizationAdminError(
      "Select a valid set of organization permissions.",
      "INVALID_INPUT",
    );
  }

  const permissions = [...new Set(value)];
  if (
    permissions.some(
      (permission) =>
        typeof permission !== "string" || !PERMISSION_SET.has(permission),
    )
  ) {
    throw new OrganizationAdminError(
      "The permission set contains an unsupported permission.",
      "INVALID_INPUT",
    );
  }

  return permissions as OrganizationPermission[];
}

function builtInPermissions(role: string): OrganizationPermission[] {
  if (role === "OWNER") return [...ORGANIZATION_PERMISSIONS];
  if (role === "ADMIN") {
    return ORGANIZATION_PERMISSIONS.filter(
      (permission) => permission !== "roles.manage",
    );
  }
  return ["members.read"];
}

function permissionsFor(
  member: {
    role: string;
    customRole: { permissions: unknown } | null;
  },
): OrganizationPermission[] {
  return member.customRole
    ? normalizePermissions(member.customRole.permissions)
    : builtInPermissions(member.role);
}

export async function requireOrganizationPermission(
  tx: Transaction,
  input: {
    environmentId: string;
    organizationId: string;
    userId: string;
    permission: OrganizationPermission;
  },
) {
  const member = await tx.organizationMember.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      organization: { environmentId: input.environmentId },
    },
    select: {
      id: true,
      role: true,
      customRole: { select: { permissions: true } },
    },
  });

  if (!member) {
    throw new OrganizationAdminError("Organization not found.", "NOT_FOUND");
  }

  if (!permissionsFor(member).includes(input.permission)) {
    throw new OrganizationAdminError(
      "Your organization role does not allow this action.",
      "FORBIDDEN",
    );
  }

  return member;
}

export async function writeOrganizationAudit(
  tx: Transaction,
  input: {
    environmentId: string;
    organizationId: string;
    userId: string;
    action: string;
    metadata?: Record<string, string | number | boolean | null>;
  },
) {
  await tx.auditLog.create({
    data: {
      environmentId: input.environmentId,
      actorUserId: input.userId,
      action: input.action,
      resourceType: "organization",
      resourceId: input.organizationId,
      metadata: input.metadata,
    },
  });
}

export async function listOrganizationCustomRoles(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  return prisma.$transaction(async (tx) => {
    await requireOrganizationPermission(tx, {
      environmentId,
      organizationId,
      userId,
      permission: "members.read",
    });

    return tx.organizationCustomRole.findMany({
      where: { organizationId, organization: { environmentId } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        organizationId: true,
        name: true,
        key: true,
        permissions: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  });
}

export async function createOrganizationCustomRole(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  name: string;
  permissions: unknown;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const name = normalizeRoleName(input.name);
  const key = roleKey(name);
  const permissions = normalizePermissions(input.permissions);

  if (!key) {
    throw new OrganizationAdminError(
      "Role names must contain letters or numbers.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    await requireOrganizationPermission(tx, {
      environmentId,
      organizationId,
      userId,
      permission: "roles.manage",
    });

    const role = await tx.organizationCustomRole.create({
      data: { organizationId, name, key, permissions },
      select: {
        id: true,
        organizationId: true,
        name: true,
        key: true,
        permissions: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.role.created",
      metadata: { roleId: role.id, roleKey: role.key },
    });

    return role;
  }).catch((error: unknown) => {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new OrganizationAdminError(
        "A role with that name already exists.",
        "ROLE_CONFLICT",
      );
    }

    throw error;
  });
}

export async function updateOrganizationCustomRole(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  roleId: string;
  name?: string;
  permissions?: unknown;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const roleId = requiredId(input.roleId, "role ID");

  if (input.name === undefined && input.permissions === undefined) {
    throw new OrganizationAdminError(
      "Provide a role name or permission set to update.",
      "INVALID_INPUT",
    );
  }

  const name =
    input.name === undefined ? undefined : normalizeRoleName(input.name);
  const key = name === undefined ? undefined : roleKey(name);
  if (key !== undefined && !key) {
    throw new OrganizationAdminError(
      "Role names must contain letters or numbers.",
      "INVALID_INPUT",
    );
  }

  const permissions =
    input.permissions === undefined
      ? undefined
      : normalizePermissions(input.permissions);

  return prisma.$transaction(async (tx) => {
    await requireOrganizationPermission(tx, {
      environmentId,
      organizationId,
      userId,
      permission: "roles.manage",
    });

    const updated = await tx.organizationCustomRole.updateMany({
      where: { id: roleId, organizationId, organization: { environmentId } },
      data: {
        ...(name === undefined ? {} : { name }),
        ...(key === undefined ? {} : { key }),
        ...(permissions === undefined ? {} : { permissions }),
      },
    });

    if (updated.count !== 1) {
      throw new OrganizationAdminError("Role not found.", "NOT_FOUND");
    }

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.role.updated",
      metadata: { roleId },
    });

    return tx.organizationCustomRole.findUniqueOrThrow({
      where: { id: roleId },
      select: {
        id: true,
        organizationId: true,
        name: true,
        key: true,
        permissions: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }).catch((error: unknown) => {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new OrganizationAdminError(
        "A role with that name already exists.",
        "ROLE_CONFLICT",
      );
    }

    throw error;
  });
}

export async function deleteOrganizationCustomRole(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  roleId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const roleId = requiredId(input.roleId, "role ID");

  return prisma.$transaction(async (tx) => {
    await requireOrganizationPermission(tx, {
      environmentId,
      organizationId,
      userId,
      permission: "roles.manage",
    });

    const role = await tx.organizationCustomRole.findFirst({
      where: { id: roleId, organizationId, organization: { environmentId } },
      select: {
        id: true,
        _count: { select: { members: true, invitations: true } },
      },
    });

    if (!role) {
      throw new OrganizationAdminError("Role not found.", "NOT_FOUND");
    }

    if (role._count.members > 0 || role._count.invitations > 0) {
      throw new OrganizationAdminError(
        "Remove this role from members and invitations before deleting it.",
        "ROLE_IN_USE",
      );
    }

    await tx.organizationCustomRole.delete({ where: { id: roleId } });
    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.role.deleted",
      metadata: { roleId },
    });

    return { id: roleId, deleted: true };
  });
}

export async function assignOrganizationCustomRole(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  memberUserId: string;
  customRoleId: string | null;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const memberUserId = requiredId(input.memberUserId, "member user ID");
  const customRoleId =
    input.customRoleId === null
      ? null
      : requiredId(input.customRoleId, "role ID");

  if (userId === memberUserId) {
    throw new OrganizationAdminError(
      "You cannot change your own role.",
      "FORBIDDEN",
    );
  }

  return prisma.$transaction(async (tx) => {
    await requireOrganizationPermission(tx, {
      environmentId,
      organizationId,
      userId,
      permission: "members.manage",
    });

    if (customRoleId) {
      const role = await tx.organizationCustomRole.findFirst({
        where: { id: customRoleId, organizationId },
        select: { id: true },
      });
      if (!role) {
        throw new OrganizationAdminError(
          "The selected custom role does not belong to this organization.",
          "INVALID_INPUT",
        );
      }
    }

    const updated = await tx.organizationMember.updateMany({
      where: {
        organizationId,
        userId: memberUserId,
        organization: { environmentId },
        role: "MEMBER",
      },
      data: { customRoleId },
    });

    if (updated.count !== 1) {
      throw new OrganizationAdminError(
        "Member not found or built-in administrator roles cannot be replaced.",
        "NOT_FOUND",
      );
    }

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.member.role_changed",
      metadata: { memberUserId, customRoleId },
    });

    return { organizationId, userId: memberUserId, customRoleId };
  });
}

export async function getOrganizationPolicies(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  return prisma.$transaction(async (tx) => {
    await requireOrganizationPermission(tx, {
      environmentId,
      organizationId,
      userId,
      permission: "security.manage",
    });

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: {
        id: true,
        domainAutoJoinEnabled: true,
        domainInvitationPolicy: true,
        requireVerifiedEmail: true,
        requireMfa: true,
        sessionMaxLifetimeSeconds: true,
        sessionIdleTimeoutSeconds: true,
      },
    });

    if (!organization) {
      throw new OrganizationAdminError("Organization not found.", "NOT_FOUND");
    }

    return organization;
  });
}

export async function updateOrganizationPolicies(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  domainAutoJoinEnabled?: boolean;
  domainInvitationPolicy?: "ANY_EMAIL" | "VERIFIED_DOMAINS_ONLY";
  requireVerifiedEmail?: boolean;
  requireMfa?: boolean;
  sessionMaxLifetimeSeconds?: number | null;
  sessionIdleTimeoutSeconds?: number | null;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const updates = {
    domainAutoJoinEnabled: input.domainAutoJoinEnabled,
    domainInvitationPolicy: input.domainInvitationPolicy,
    requireVerifiedEmail: input.requireVerifiedEmail,
    requireMfa: input.requireMfa,
    sessionMaxLifetimeSeconds: input.sessionMaxLifetimeSeconds,
    sessionIdleTimeoutSeconds: input.sessionIdleTimeoutSeconds,
  };

  if (!Object.values(updates).some((value) => value !== undefined)) {
    throw new OrganizationAdminError(
      "Provide at least one organization policy to update.",
      "INVALID_INPUT",
    );
  }

  if (
    input.domainInvitationPolicy !== undefined &&
    input.domainInvitationPolicy !== "ANY_EMAIL" &&
    input.domainInvitationPolicy !== "VERIFIED_DOMAINS_ONLY"
  ) {
    throw new OrganizationAdminError(
      "The invitation policy is invalid.",
      "INVALID_INPUT",
    );
  }

  for (const [label, value] of [
    ["Maximum session lifetime", input.sessionMaxLifetimeSeconds],
    ["Session idle timeout", input.sessionIdleTimeoutSeconds],
  ] as const) {
    if (
      value !== undefined &&
      value !== null &&
      (!Number.isSafeInteger(value) || value < 60 || value > MAX_SESSION_SECONDS)
    ) {
      throw new OrganizationAdminError(
        `${label} must be between 60 seconds and 90 days.`,
        "INVALID_INPUT",
      );
    }
  }

  return prisma.$transaction(async (tx) => {
    await requireOrganizationPermission(tx, {
      environmentId,
      organizationId,
      userId,
      permission: "security.manage",
    });

    const updated = await tx.organization.updateMany({
      where: { id: organizationId, environmentId },
      data: updates,
    });

    if (updated.count !== 1) {
      throw new OrganizationAdminError("Organization not found.", "NOT_FOUND");
    }

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.security_policy.updated",
      metadata: {
        changedFields: Object.keys(updates)
          .filter((key) => updates[key as keyof typeof updates] !== undefined)
          .join(","),
      },
    });

    return tx.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: {
        id: true,
        domainAutoJoinEnabled: true,
        domainInvitationPolicy: true,
        requireVerifiedEmail: true,
        requireMfa: true,
        sessionMaxLifetimeSeconds: true,
        sessionIdleTimeoutSeconds: true,
      },
    });
  });
}

export async function listOrganizationAuditHistory(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  limit?: number;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const limit = input.limit ?? 50;

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new OrganizationAdminError(
      "Audit history limit must be between 1 and 100.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    await requireOrganizationPermission(tx, {
      environmentId,
      organizationId,
      userId,
      permission: "audit.read",
    });

    return tx.auditLog.findMany({
      where: {
        environmentId,
        resourceType: "organization",
        resourceId: organizationId,
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        actorUserId: true,
        action: true,
        metadata: true,
        createdAt: true,
      },
    });
  });
}

export async function autoJoinOrganizationForVerifiedEmail(input: {
  tx: Transaction;
  environmentId: string;
  userId: string;
  email: string;
}) {
  const separator = input.email.lastIndexOf("@");
  if (separator <= 0 || separator === input.email.length - 1) return 0;
  const domain = input.email.slice(separator + 1).trim().toLowerCase();

  const verifiedDomains = await input.tx.organizationSsoDomain.findMany({
    where: {
      environmentId: input.environmentId,
      normalizedDomain: domain,
      verifiedAt: { not: null },
      organization: {
        domainAutoJoinEnabled: true,
        members: { none: { userId: input.userId } },
      },
    },
    select: { organizationId: true },
  });

  if (verifiedDomains.length === 0) return 0;

  let created = 0;
  for (const { organizationId } of verifiedDomains) {
    const result = await input.tx.organizationMember.createMany({
      data: [{
        organizationId,
        userId: input.userId,
        role: "MEMBER",
      }],
      skipDuplicates: true,
    });

    if (result.count !== 1) continue;
    created += result.count;
    await writeOrganizationAudit(input.tx, {
      environmentId: input.environmentId,
      organizationId,
      userId: input.userId,
      action: "organization.member.auto_joined",
      metadata: { emailDomain: domain },
    });
  }

  return created;
}
