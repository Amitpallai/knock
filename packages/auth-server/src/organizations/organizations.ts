import { prisma } from "database";
import {
  requireOrganizationPermission,
  writeOrganizationAudit,
} from "./organization-admin";

const VALID_ROLES = ["ADMIN", "MEMBER"] as const;
type ManagedRole = (typeof VALID_ROLES)[number];

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export class OrganizationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "SLUG_CONFLICT"
      | "ALREADY_MEMBER"
      | "OWNER_PROTECTED"
      | "USER_NOT_FOUND",
  ) {
    super(message);
    this.name = "OrganizationError";
  }
}

function requiredId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
    throw new OrganizationError(`A valid ${label} is required.`, "INVALID_INPUT");
  }
  return value.trim();
}

function normalizeName(value: string): string {
  if (typeof value !== "string") {
    throw new OrganizationError("A valid organization name is required.", "INVALID_INPUT");
  }

  const name = value.trim();
  if (name.length < 2 || name.length > 80) {
    throw new OrganizationError(
      "Organization names must contain between 2 and 80 characters.",
      "INVALID_INPUT",
    );
  }
  return name;
}

function createBaseSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}

function requireManager(membership: {
  role: string;
  customRole: { permissions: unknown } | null;
}): void {
  if (membership.role === "OWNER" || membership.role === "ADMIN") return;

  if (
    Array.isArray(membership.customRole?.permissions) &&
    membership.customRole.permissions.includes("members.manage")
  ) {
    return;
  }

  throw new OrganizationError(
    "Your organization role cannot manage members.",
    "FORBIDDEN",
  );
}

async function getMembership(
  tx: Transaction,
  organizationId: string,
  userId: string,
) {
  const membership = await tx.organizationMember.findUnique({
    where: {
      organizationId_userId: { organizationId, userId },
    },
    select: {
      id: true,
      role: true,
      customRole: { select: { permissions: true } },
    },
  });

  if (!membership) {
    throw new OrganizationError("Organization not found.", "NOT_FOUND");
  }

  return membership;
}

async function getManager(
  tx: Transaction,
  organizationId: string,
  userId: string,
) {
  const membership = await getMembership(tx, organizationId, userId);
  requireManager(membership);
  return membership;
}

function validateManagedRole(role: string): asserts role is ManagedRole {
  if (!VALID_ROLES.includes(role as ManagedRole)) {
    throw new OrganizationError("Invalid organization role.", "INVALID_INPUT");
  }
}

function protectRoleChange(
  actorRole: string,
  targetRole: string,
  nextRole?: string,
) {
  if (targetRole === "OWNER") {
    throw new OrganizationError(
      "Organization ownership cannot be changed through member management.",
      "OWNER_PROTECTED",
    );
  }

  if (actorRole !== "OWNER" && (targetRole === "ADMIN" || nextRole === "ADMIN")) {
    throw new OrganizationError(
      "Only an organization owner can manage administrators.",
      "FORBIDDEN",
    );
  }
}

export async function createOrganization(input: {
  environmentId: string;
  userId: string;
  name: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const userId = requiredId(input.userId, "user ID");
  const name = normalizeName(input.name);
  const baseSlug = createBaseSlug(name);

  if (!baseSlug) {
    throw new OrganizationError(
      "The organization name must contain letters or numbers.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    const user = await tx.authUser.findFirst({
      where: { id: userId, environmentId, disabledAt: null },
      select: { id: true },
    });

    if (!user) {
      throw new OrganizationError("User not found.", "USER_NOT_FOUND");
    }

    let slug = baseSlug;
    let suffix = 2;

    while (
      await tx.organization.findUnique({
        where: {
          environmentId_slug: { environmentId, slug },
        },
        select: { id: true },
      })
    ) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;

      if (suffix > 1000) {
        throw new OrganizationError(
          "Unable to generate a unique organization slug.",
          "SLUG_CONFLICT",
        );
      }
    }

    const organization = await tx.organization.create({
      data: { environmentId, name, slug },
      select: {
        id: true,
        environmentId: true,
        name: true,
        slug: true,
        createdAt: true,
      },
    });

    await tx.organizationMember.create({
      data: {
        organizationId: organization.id,
        userId,
        role: "OWNER",
      },
    });

    return { ...organization, role: "OWNER" as const };
  });
}

export async function listUserOrganizations(input: {
  environmentId: string;
  userId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const userId = requiredId(input.userId, "user ID");

  return prisma.organizationMember.findMany({
    where: {
      userId,
      organization: { environmentId },
    },
    orderBy: { createdAt: "asc" },
    select: {
      role: true,
      createdAt: true,
      organization: {
        select: {
          id: true,
          name: true,
          slug: true,
          createdAt: true,
        },
      },
    },
  });
}

export async function getOrganization(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  return prisma.$transaction(async (tx) => {
    const membership = await getMembership(tx, organizationId, userId);

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!organization) {
      throw new OrganizationError("Organization not found.", "NOT_FOUND");
    }

    return { ...organization, role: membership.role };
  });
}

export async function updateOrganization(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  name?: string;
  slug?: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  if (input.name === undefined && input.slug === undefined) {
    throw new OrganizationError("Provide a name or slug to update.", "INVALID_INPUT");
  }

  const name = input.name === undefined ? undefined : normalizeName(input.name);
  const slug = input.slug === undefined ? undefined : createBaseSlug(input.slug);

  if (slug !== undefined && !slug) {
    throw new OrganizationError("Provide a valid organization slug.", "INVALID_INPUT");
  }

  return prisma.$transaction(async (tx) => {
    const manager = await getManager(tx, organizationId, userId);

    const existing = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!existing) {
      throw new OrganizationError("Organization not found.", "NOT_FOUND");
    }

    if (slug) {
      const conflict = await tx.organization.findUnique({
        where: {
          environmentId_slug: { environmentId, slug },
        },
        select: { id: true },
      });

      if (conflict && conflict.id !== organizationId) {
        throw new OrganizationError("That organization slug is already in use.", "SLUG_CONFLICT");
      }
    }

    const updated = await tx.organization.update({
      where: { id: organizationId },
      data: { ...(name !== undefined ? { name } : {}), ...(slug ? { slug } : {}) },
      select: {
        id: true,
        name: true,
        slug: true,
        updatedAt: true,
      },
    });

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.profile.updated",
      metadata: { changedName: name !== undefined, changedSlug: slug !== undefined },
    });

    return updated;
  });
}

export async function listOrganizationMembers(input: {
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

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!organization) {
      throw new OrganizationError("Organization not found.", "NOT_FOUND");
    }

    return tx.organizationMember.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        userId: true,
        role: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            firstName: true,
            lastName: true,
            imageUrl: true,
          },
        },
        customRole: { select: { id: true, name: true, key: true } },
      },
    });
  });
}

export async function addOrganizationMember(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  memberUserId: string;
  role?: ManagedRole;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const memberUserId = requiredId(input.memberUserId, "member user ID");
  const role = input.role ?? "MEMBER";

  validateManagedRole(role);

  return prisma.$transaction(async (tx) => {
    const manager = await getManager(tx, organizationId, userId);

    if (manager.role !== "OWNER" && role === "ADMIN") {
      throw new OrganizationError(
        "Only an organization owner can add administrators.",
        "FORBIDDEN",
      );
    }

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!organization) {
      throw new OrganizationError("Organization not found.", "NOT_FOUND");
    }

    const targetUser = await tx.authUser.findFirst({
      where: { id: memberUserId, environmentId, disabledAt: null },
      select: { id: true },
    });

    if (!targetUser) {
      throw new OrganizationError(
        "The user does not exist in this environment.",
        "USER_NOT_FOUND",
      );
    }

    const existing = await tx.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: memberUserId },
      },
      select: { id: true },
    });

    if (existing) {
      throw new OrganizationError("This user is already a member.", "ALREADY_MEMBER");
    }

    const member = await tx.organizationMember.create({
      data: { organizationId, userId: memberUserId, role },
      select: {
        id: true,
        organizationId: true,
        userId: true,
        role: true,
        createdAt: true,
      },
    });

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.member.added",
      metadata: { memberUserId, role },
    });

    return member;
  });
}

export async function updateOrganizationMemberRole(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  memberUserId: string;
  role: ManagedRole;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const memberUserId = requiredId(input.memberUserId, "member user ID");

  validateManagedRole(input.role);

  if (userId === memberUserId) {
    throw new OrganizationError("You cannot change your own role.", "FORBIDDEN");
  }

  return prisma.$transaction(async (tx) => {
    const manager = await getManager(tx, organizationId, userId);

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!organization) {
      throw new OrganizationError("Organization not found.", "NOT_FOUND");
    }

    const target = await getMembership(tx, organizationId, memberUserId);
    protectRoleChange(manager.role, target.role, input.role);

    const member = await tx.organizationMember.update({
      where: {
        organizationId_userId: { organizationId, userId: memberUserId },
      },
      data: { role: input.role },
      select: {
        id: true,
        organizationId: true,
        userId: true,
        role: true,
        createdAt: true,
      },
    });

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.member.role_changed",
      metadata: { memberUserId, role: input.role },
    });

    return member;
  });
}

export async function removeOrganizationMember(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  memberUserId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const memberUserId = requiredId(input.memberUserId, "member user ID");

  if (userId === memberUserId) {
    throw new OrganizationError(
      "You cannot remove yourself through member management.",
      "FORBIDDEN",
    );
  }

  return prisma.$transaction(async (tx) => {
    const manager = await getManager(tx, organizationId, userId);

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!organization) {
      throw new OrganizationError("Organization not found.", "NOT_FOUND");
    }

    const target = await getMembership(tx, organizationId, memberUserId);
    protectRoleChange(manager.role, target.role);

    const removed = await tx.organizationMember.delete({
      where: {
        organizationId_userId: { organizationId, userId: memberUserId },
      },
      select: { id: true, userId: true, role: true },
    });

    await tx.authSession.updateMany({
      where: {
        userId: memberUserId,
        environmentId,
        activeOrganizationId: organizationId,
      },
      data: { activeOrganizationId: null },
    });

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.member.removed",
      metadata: { memberUserId },
    });

    return removed;
  });
}
export async function transferOrganizationOwnership(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  newOwnerUserId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const newOwnerUserId = requiredId(input.newOwnerUserId, "new owner user ID");

  if (userId === newOwnerUserId) {
    throw new OrganizationError(
      "The new owner must be another organization member.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    const currentOwner = await getMembership(tx, organizationId, userId);

    if (currentOwner.role !== "OWNER") {
      throw new OrganizationError(
        "Only the current organization owner can transfer ownership.",
        "FORBIDDEN",
      );
    }

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!organization) {
      throw new OrganizationError("Organization not found.", "NOT_FOUND");
    }

    const newOwnerUser = await tx.authUser.findFirst({
      where: {
        id: newOwnerUserId,
        environmentId,
        disabledAt: null,
      },
      select: { id: true },
    });

    if (!newOwnerUser) {
      throw new OrganizationError(
        "The new owner must be an active user in this environment.",
        "USER_NOT_FOUND",
      );
    }

    const targetMembership = await getMembership(
      tx,
      organizationId,
      newOwnerUserId,
    );

    if (targetMembership.role === "OWNER") {
      throw new OrganizationError(
        "The selected user is already an organization owner.",
        "INVALID_INPUT",
      );
    }

    // Conditional update prevents two concurrent transfers from both
    // demoting/promoting owners. The transaction rolls back on failure.
    const demoted = await tx.organizationMember.updateMany({
      where: {
        organizationId,
        userId,
        role: "OWNER",
      },
      data: { role: "ADMIN" },
    });

    if (demoted.count !== 1) {
      throw new OrganizationError(
        "Ownership changed concurrently. Refresh and try again.",
        "OWNER_PROTECTED",
      );
    }

    const promoted = await tx.organizationMember.update({
      where: {
        organizationId_userId: {
          organizationId,
          userId: newOwnerUserId,
        },
      },
      data: { role: "OWNER" },
      select: {
        id: true,
        organizationId: true,
        userId: true,
        role: true,
        createdAt: true,
      },
    });

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.ownership.transferred",
      metadata: { newOwnerUserId },
    });

    return {
      organizationId,
      previousOwnerUserId: userId,
      newOwner: promoted,
    };
  });
}
export async function deleteOrganization(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  return prisma.$transaction(async (tx) => {
    const membership = await getMembership(tx, organizationId, userId);

    if (membership.role !== "OWNER") {
      throw new OrganizationError(
        "Only the organization owner can delete it.",
        "FORBIDDEN",
      );
    }

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!organization) {
      throw new OrganizationError("Organization not found.", "NOT_FOUND");
    }

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.deleted",
    });
    await tx.organization.delete({ where: { id: organizationId } });
    return { id: organizationId, deleted: true };
  });
}

export async function setActiveOrganization(input: {
  environmentId: string;
  sessionId: string;
  userId: string;
  organizationId: string | null;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const sessionId = requiredId(input.sessionId, "session ID");
  const userId = requiredId(input.userId, "user ID");
  const organizationId =
    input.organizationId === null
      ? null
      : requiredId(input.organizationId, "organization ID");

  return prisma.$transaction(async (tx) => {
    if (organizationId !== null) {
      const membership = await tx.organizationMember.findFirst({
        where: {
          organizationId,
          userId,
          organization: { environmentId },
        },
        select: {
          id: true,
          organization: {
            select: {
              requireVerifiedEmail: true,
              requireMfa: true,
            },
          },
        },
      });

      if (!membership) {
        throw new OrganizationError(
          "You are not a member of that organization.",
          "NOT_FOUND",
        );
      }

      if (membership.organization.requireVerifiedEmail) {
        const user = await tx.authUser.findFirst({
          where: { id: userId, environmentId, disabledAt: null },
          select: { emailVerifiedAt: true },
        });

        if (!user?.emailVerifiedAt) {
          throw new OrganizationError(
            "Verify your email before switching to this organization.",
            "FORBIDDEN",
          );
        }
      }

      if (membership.organization.requireMfa) {
        const credential = await tx.authMfaCredential.findFirst({
          where: { userId, enabledAt: { not: null } },
          select: { id: true },
        });

        if (!credential) {
          throw new OrganizationError(
            "Enroll in multi-factor authentication before switching to this organization.",
            "FORBIDDEN",
          );
        }
      }
    }

    const now = new Date();
    const updated = await tx.authSession.updateMany({
      where: {
        id: sessionId,
        environmentId,
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { activeOrganizationId: organizationId },
    });

    if (updated.count !== 1) {
      throw new OrganizationError(
        "The active session could not be found.",
        "NOT_FOUND",
      );
    }

    return { activeOrganizationId: organizationId };
  });
}