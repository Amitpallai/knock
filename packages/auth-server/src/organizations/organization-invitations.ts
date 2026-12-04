import { createHash, randomBytes } from "node:crypto";
import { prisma } from "database";
import { consumeRateLimit } from "../redis/rate-limit";
import {
  requireOrganizationPermission,
  writeOrganizationAudit,
} from "./organization-admin";

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type InvitationRole = "ADMIN" | "MEMBER";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_INVITATION_INDEX =
  "OrganizationInvitation_one_pending_per_org_email";

function isPendingInvitationUniqueConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const candidate = error as {
    code?: unknown;
    meta?: { target?: unknown };
  };

  if (candidate.code !== "P2002") return false;

  const target = candidate.meta?.target;

  if (typeof target === "string") {
    return target.includes(PENDING_INVITATION_INDEX);
  }

  return (
    Array.isArray(target) &&
    target.includes("organizationId") &&
    target.includes("normalizedEmail")
  );
}

export class OrganizationInvitationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "ALREADY_MEMBER"
      | "INVITATION_EXISTS"
      | "INVITATION_INVALID"
      | "INVITATION_EXPIRED"
      | "EMAIL_MISMATCH"
      | "EMAIL_NOT_VERIFIED"
      | "RATE_LIMITED"
      | "USER_NOT_FOUND",
  ) {
    super(message);
    this.name = "OrganizationInvitationError";
  }
}

function requiredId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
    throw new OrganizationInvitationError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }
  return value.trim();
}

function normalizeEmail(value: string): string {
  if (typeof value !== "string" || value.length > 320) {
    throw new OrganizationInvitationError("A valid email is required.", "INVALID_INPUT");
  }

  const email = value.trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new OrganizationInvitationError("A valid email is required.", "INVALID_INPUT");
  }

  return email;
}

function validateRole(role: string): asserts role is InvitationRole {
  if (role !== "ADMIN" && role !== "MEMBER") {
    throw new OrganizationInvitationError(
      "Invitations can only grant ADMIN or MEMBER roles.",
      "INVALID_INPUT",
    );
  }
}

async function getManager(
  tx: Transaction,
  environmentId: string,
  organizationId: string,
  userId: string,
) {
  return requireOrganizationPermission(tx, {
    environmentId,
    organizationId,
    userId,
    permission: "invitations.manage",
  });
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function enforceRateLimit(input: {
  namespace: string;
  identifier: string;
  limit: number;
}): Promise<void> {
  const result = await consumeRateLimit({
    namespace: input.namespace,
    identifier: input.identifier,
    limit: input.limit,
    windowSeconds: 3600,
  });

  if (!result.allowed) {
    throw new OrganizationInvitationError(
      "Too many invitation requests. Please try again later.",
      "RATE_LIMITED",
    );
  }
}

/**
 * Creates a seven-day invitation. The raw token is returned once for email delivery.
 * Never include token in an API response or persist it in plaintext.
 */
export async function createOrganizationInvitation(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  email: string;
  role?: InvitationRole;
  customRoleId?: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const normalizedEmail = normalizeEmail(input.email);
  const email = input.email.trim();
  const customRoleId = input.customRoleId
    ? requiredId(input.customRoleId, "custom role ID")
    : null;
  const role = customRoleId ? "MEMBER" : (input.role ?? "MEMBER");

  validateRole(role);
  if (customRoleId && input.role === "ADMIN") {
    throw new OrganizationInvitationError(
      "A custom role cannot be combined with the ADMIN role.",
      "INVALID_INPUT",
    );
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);

  await enforceRateLimit({
    namespace: "organization:invite:create",
    identifier: `${environmentId}:${organizationId}:${userId}:${normalizedEmail}`,
    limit: 10,
  });

  const invitation = await (async () => {
    try {
      return await prisma.$transaction(async (tx) => {
    const manager = await getManager(tx, environmentId, organizationId, userId);

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true, domainInvitationPolicy: true },
    });

    if (!organization) {
      throw new OrganizationInvitationError("Organization not found.", "NOT_FOUND");
    }

    if (manager.role !== "OWNER" && role === "ADMIN") {
      throw new OrganizationInvitationError(
        "Only the organization owner can invite administrators.",
        "FORBIDDEN",
      );
    }

    if (customRoleId) {
      const customRole = await tx.organizationCustomRole.findFirst({
        where: { id: customRoleId, organizationId },
        select: { id: true },
      });

      if (!customRole) {
        throw new OrganizationInvitationError(
          "The custom role does not belong to this organization.",
          "INVALID_INPUT",
        );
      }
    }

    if (organization.domainInvitationPolicy === "VERIFIED_DOMAINS_ONLY") {
      const emailDomain = normalizedEmail.slice(normalizedEmail.lastIndexOf("@") + 1);
      const verifiedDomain = await tx.organizationSsoDomain.findFirst({
        where: {
          organizationId,
          environmentId,
          normalizedDomain: emailDomain,
          verifiedAt: { not: null },
        },
        select: { id: true },
      });

      if (!verifiedDomain) {
        throw new OrganizationInvitationError(
          "Invitations are restricted to verified organization domains.",
          "FORBIDDEN",
        );
      }
    }

    const inviter = await tx.authUser.findFirst({
      where: {
        id: userId,
        environmentId,
        disabledAt: null,
        emailVerifiedAt: { not: null },
      },
      select: { id: true },
    });

    if (!inviter) {
      throw new OrganizationInvitationError(
        "A verified, active account is required to invite members.",
        "EMAIL_NOT_VERIFIED",
      );
    }

    const existingUser = await tx.authUser.findFirst({
      where: { environmentId, normalizedEmail, disabledAt: null },
      select: { id: true },
    });

    if (existingUser) {
      const existingMembership = await tx.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId,
            userId: existingUser.id,
          },
        },
        select: { id: true },
      });

      if (existingMembership) {
        throw new OrganizationInvitationError(
          "This user is already a member.",
          "ALREADY_MEMBER",
        );
      }
    }

    const pending = await tx.organizationInvitation.findFirst({
      where: {
        organizationId,
        normalizedEmail,
        status: "PENDING",
        expiresAt: { gt: now },
      },
      select: { id: true },
    });

    if (pending) {
      throw new OrganizationInvitationError(
        "An active invitation already exists for this email.",
        "INVITATION_EXISTS",
      );
    }

    await tx.organizationInvitation.updateMany({
      where: {
        organizationId,
        normalizedEmail,
        status: "PENDING",
        expiresAt: { lte: now },
      },
      data: { status: "CANCELED", canceledAt: now },
    });


    const invitation = await tx.organizationInvitation.create({
      data: {
        environmentId,
        organizationId,
        email,
        normalizedEmail,
        role,
        customRoleId,
        tokenHash,
        status: "PENDING",
        expiresAt,
        invitedByUserId: userId,
      },
      select: {
        id: true,
        organizationId: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.invitation.created",
      metadata: {
        invitationId: invitation.id,
        emailDomain: normalizedEmail.slice(normalizedEmail.lastIndexOf("@") + 1),
        role,
        customRoleId,
      },
    });

    return invitation;
      });
    } catch (error) {
      if (isPendingInvitationUniqueConflict(error)) {
        throw new OrganizationInvitationError(
          "An active invitation already exists for this email.",
          "INVITATION_EXISTS",
        );
      }
      throw error;
    }
  })();

  return { invitation, token };
}

/** Lists invitations without exposing token hashes or raw tokens. */
export async function listOrganizationInvitations(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");

  return prisma.$transaction(async (tx) => {
    await getManager(tx, environmentId, organizationId, userId);

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!organization) {
      throw new OrganizationInvitationError("Organization not found.", "NOT_FOUND");
    }

    return tx.organizationInvitation.findMany({
      where: { organizationId, environmentId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
        invitedBy: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
        customRole: { select: { id: true, name: true, key: true } },
      },
    });
  });
}

/** Cancels a pending invitation. */
export async function cancelOrganizationInvitation(input: {
  environmentId: string;
  organizationId: string;
  userId: string;
  invitationId: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const organizationId = requiredId(input.organizationId, "organization ID");
  const userId = requiredId(input.userId, "user ID");
  const invitationId = requiredId(input.invitationId, "invitation ID");

  return prisma.$transaction(async (tx) => {
    const manager = await getManager(tx, environmentId, organizationId, userId);

    const organization = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!organization) {
      throw new OrganizationInvitationError("Organization not found.", "NOT_FOUND");
    }

    const invitation = await tx.organizationInvitation.findFirst({
      where: { id: invitationId, organizationId, environmentId, status: "PENDING" },
      select: { id: true, role: true },
    });

    if (!invitation) {
      throw new OrganizationInvitationError(
        "Pending invitation not found.",
        "NOT_FOUND",
      );
    }

    if (manager.role !== "OWNER" && invitation.role === "ADMIN") {
      throw new OrganizationInvitationError(
        "Only the organization owner can cancel administrator invitations.",
        "FORBIDDEN",
      );
    }

    const result = await tx.organizationInvitation.updateMany({
      where: {
        id: invitationId,
        organizationId,
        environmentId,
        status: "PENDING",
        expiresAt: { gt: new Date() },
      },
      data: { status: "CANCELED", canceledAt: new Date() },
    });

    if (result.count !== 1) {
      throw new OrganizationInvitationError(
        "The invitation is no longer active.",
        "INVITATION_INVALID",
      );
    }

    await writeOrganizationAudit(tx, {
      environmentId,
      organizationId,
      userId,
      action: "organization.invitation.canceled",
      metadata: { invitationId },
    });

    return { id: invitationId, canceled: true };
  });
}

/**
 * Accepts an invitation for the authenticated user only.
 * The invitation claim and membership creation occur in one transaction.
 */
export async function acceptOrganizationInvitation(input: {
  environmentId: string;
  userId: string;
  token: string;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");
  const userId = requiredId(input.userId, "user ID");

  if (
    typeof input.token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.token)
  ) {
    throw new OrganizationInvitationError(
      "The invitation link is invalid or expired.",
      "INVITATION_INVALID",
    );
  }

  await enforceRateLimit({
    namespace: "organization:invite:accept",
    identifier: `${environmentId}:${userId}`,
    limit: 10,
  });

  const tokenHash = hashToken(input.token);
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const user = await tx.authUser.findFirst({
      where: { id: userId, environmentId, disabledAt: null },
      select: {
        id: true,
        normalizedEmail: true,
        emailVerifiedAt: true,
      },
    });

    if (!user) {
      throw new OrganizationInvitationError("User not found.", "USER_NOT_FOUND");
    }

    if (!user.emailVerifiedAt || !user.normalizedEmail) {
      throw new OrganizationInvitationError(
        "Verify your email before accepting an organization invitation.",
        "EMAIL_NOT_VERIFIED",
      );
    }

    const invitation = await tx.organizationInvitation.findFirst({
      where: {
        tokenHash,
        environmentId,
        status: "PENDING",
        organization: { environmentId },
      },
      select: {
        id: true,
        organizationId: true,
        normalizedEmail: true,
        role: true,
        customRoleId: true,
        expiresAt: true,
        organization: {
          select: { id: true, name: true, slug: true },
        },
      },
    });

    if (!invitation) {
      throw new OrganizationInvitationError(
        "The invitation link is invalid or has already been used.",
        "INVITATION_INVALID",
      );
    }

    if (invitation.expiresAt <= now) {
      throw new OrganizationInvitationError(
        "This invitation has expired.",
        "INVITATION_EXPIRED",
      );
    }

    if (user.normalizedEmail.toLowerCase() !== invitation.normalizedEmail) {
      throw new OrganizationInvitationError(
        "Sign in with the verified email address that received this invitation.",
        "EMAIL_MISMATCH",
      );
    }

    const existingMembership = await tx.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: invitation.organizationId,
          userId,
        },
      },
      select: { id: true },
    });

    if (existingMembership) {
      throw new OrganizationInvitationError(
        "You are already a member of this organization.",
        "ALREADY_MEMBER",
      );
    }

    const claimed = await tx.organizationInvitation.updateMany({
      where: {
        id: invitation.id,
        tokenHash,
        status: "PENDING",
        expiresAt: { gt: now },
      },
      data: { status: "ACCEPTED", acceptedAt: now },
    });

    if (claimed.count !== 1) {
      throw new OrganizationInvitationError(
        "This invitation has already been used or is no longer active.",
        "INVITATION_INVALID",
      );
    }

    const membership = await tx.organizationMember.create({
      data: {
        organizationId: invitation.organizationId,
        userId,
        role: invitation.role,
        customRoleId: invitation.customRoleId,
      },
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
      organizationId: invitation.organizationId,
      userId,
      action: "organization.invitation.accepted",
      metadata: {
        invitationId: invitation.id,
        customRoleId: invitation.customRoleId,
      },
    });

    return {
      membership,
      organization: invitation.organization,
    };
  });
}