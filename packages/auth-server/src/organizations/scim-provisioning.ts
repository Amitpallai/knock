import { prisma } from "database";
import {
  OrganizationScimError,
  writeOrganizationScimAudit,
} from "./scim";
import { normalizeUsername } from "../users/username";

type Transaction = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export type ScimUserInput = {
  externalId: string;
  userName: string;
  active: boolean;
  email?: string;
  givenName?: string;
  familyName?: string;
};

function validateUser(input: ScimUserInput): ScimUserInput {
  if (
    typeof input.externalId !== "string" ||
    !input.externalId.trim() ||
    input.externalId.length > 255 ||
    typeof input.userName !== "string" ||
    !input.userName.trim() ||
    input.userName.length > 320 ||
    typeof input.active !== "boolean"
  ) {
    throw new OrganizationScimError(
      "A valid SCIM user, externalId, userName, and active value are required.",
      "INVALID_INPUT",
    );
  }

  for (const [label, value] of [
    ["email", input.email],
    ["givenName", input.givenName],
    ["familyName", input.familyName],
  ] as const) {
    if (
      value !== undefined &&
      (typeof value !== "string" || value.length > 320)
    ) {
      throw new OrganizationScimError(
        `The SCIM ${label} value is invalid.`,
        "INVALID_INPUT",
      );
    }
  }

  if (
    input.email !== undefined &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())
  ) {
    throw new OrganizationScimError(
      "The SCIM email value is invalid.",
      "INVALID_INPUT",
    );
  }

  return {
    externalId: input.externalId.trim(),
    userName: normalizeUsername(input.userName),
    active: input.active,
    email: input.email?.trim().toLowerCase(),
    givenName: input.givenName?.trim() || undefined,
    familyName: input.familyName?.trim() || undefined,
  };
}

function normalizeEmail(input: ScimUserInput): string | null {
  const candidate = input.email ?? input.userName;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) return null;
  return candidate.toLowerCase();
}

async function syncOrganizationMembership(
  tx: Transaction,
  environmentId: string,
  organizationId: string,
  userId: string,
  active: boolean,
) {
  const existing = await tx.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true },
  });

  if (active && !existing) {
    await tx.organizationMember.create({
      data: { organizationId, userId, role: "MEMBER" },
    });
  } else if (!active && existing) {
    if (existing.role === "OWNER") {
      throw new OrganizationScimError(
        "SCIM cannot deactivate an organization owner.",
        "CONFLICT",
      );
    }

    await tx.organizationMember.delete({
      where: { organizationId_userId: { organizationId, userId } },
    });
    await tx.authSession.updateMany({
      where: {
        environmentId,
        userId,
        activeOrganizationId: organizationId,
      },
      data: { activeOrganizationId: null },
    });
  }
}

export async function provisionScimUser(input: {
  environmentId: string;
  organizationId: string;
  user: ScimUserInput;
}) {
  const environmentId = input.environmentId;
  const organizationId = input.organizationId;
  const user = validateUser(input.user);
  const normalizedEmail = normalizeEmail(user);

  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.findFirst({
      where: { id: organizationId, environmentId },
      select: { id: true },
    });

    if (!org) {
      throw new OrganizationScimError("Organization not found.", "NOT_FOUND");
    }

    const existingMapping = await tx.organizationScimUser.findFirst({
      where: {
        organizationId,
        OR: [
          { externalId: user.externalId },
          { userName: { equals: user.userName, mode: "insensitive" } },
          ...(normalizedEmail ? [{ user: { normalizedEmail } }] : []),
        ],
      },
      select: {
        id: true,
        userId: true,
        externalId: true,
        user: { select: { id: true, disabledAt: true } },
      },
    });

    if (existingMapping && existingMapping.externalId !== user.externalId) {
      throw new OrganizationScimError(
        "The SCIM user name is already provisioned with a different externalId.",
        "CONFLICT",
      );
    }

    let account = existingMapping?.user ?? null;

    if (!account) {
      account = normalizedEmail
        ? await tx.authUser.findFirst({
            where: { environmentId, normalizedEmail },
            select: { id: true, disabledAt: true },
          })
        : await tx.authUser.findFirst({
            where: {
              environmentId,
              username: { equals: user.userName, mode: "insensitive" },
            },
            select: { id: true, disabledAt: true },
          });
    }

    if (account?.disabledAt) {
      throw new OrganizationScimError(
        "A disabled account cannot be provisioned by SCIM.",
        "CONFLICT",
      );
    }

    if (!account) {
      account = await tx.authUser.create({
        data: {
          environmentId,
          email: normalizedEmail,
          normalizedEmail,
          username: normalizedEmail ? null : user.userName,
          firstName: user.givenName ?? null,
          lastName: user.familyName ?? null,
          emailVerifiedAt: null,
        },
        select: { id: true, disabledAt: true },
      });
    } else {
      await tx.authUser.update({
        where: { id: account.id },
        data: {
          ...(normalizedEmail
            ? { email: normalizedEmail, normalizedEmail }
            : {}),
          firstName: user.givenName ?? null,
          lastName: user.familyName ?? null,
        },
      });
    }

    const mapping = existingMapping
      ? await tx.organizationScimUser.update({
          where: { id: existingMapping.id },
          data: { userName: user.userName, active: user.active },
          select: {
            id: true,
            externalId: true,
            userName: true,
            active: true,
            createdAt: true,
            updatedAt: true,
          },
        })
      : await tx.organizationScimUser.create({
          data: {
            organizationId,
            userId: account.id,
            externalId: user.externalId,
            userName: user.userName,
            active: user.active,
          },
          select: {
            id: true,
            externalId: true,
            userName: true,
            active: true,
            createdAt: true,
            updatedAt: true,
          },
        });

    await syncOrganizationMembership(
      tx,
      environmentId,
      organizationId,
      account.id,
      user.active,
    );

    await writeOrganizationScimAudit(tx, {
      environmentId,
      organizationId,
      action: "organization.scim.user.synchronized",
      metadata: {
        scimUserId: mapping.id,
        userId: account.id,
        active: user.active,
      },
    });

    const profile = await tx.authUser.findUniqueOrThrow({
      where: { id: account.id },
      select: {
        id: true,
        email: true,
        username: true,
        firstName: true,
        lastName: true,
      },
    });

    return { mapping, user: profile };
  });
}

export async function getScimUser(input: {
  organizationId: string;
  scimUserId: string;
}) {
  const result = await prisma.organizationScimUser.findFirst({
    where: { id: input.scimUserId, organizationId: input.organizationId },
    select: {
      id: true,
      externalId: true,
      userName: true,
      active: true,
      createdAt: true,
      updatedAt: true,
      user: {
        select: {
          id: true,
          email: true,
          username: true,
          firstName: true,
          lastName: true,
        },
      },
    },
  });

  if (!result) {
    throw new OrganizationScimError("SCIM user not found.", "NOT_FOUND");
  }

  return result;
}

export async function listScimUsers(input: {
  organizationId: string;
  startIndex: number;
  count: number;
  filter?: { externalId?: string; userName?: string };
}) {
  const where = {
    organizationId: input.organizationId,
    ...(input.filter?.externalId
      ? { externalId: input.filter.externalId }
      : {}),
    ...(input.filter?.userName
      ? { userName: input.filter.userName.trim() }
      : {}),
  };
  const [totalResults, resources] = await prisma.$transaction([
    prisma.organizationScimUser.count({ where }),
    prisma.organizationScimUser.findMany({
      where,
      orderBy: { createdAt: "asc" },
      skip: input.startIndex - 1,
      take: input.count,
      select: {
        id: true,
        externalId: true,
        userName: true,
        active: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    }),
  ]);

  return { totalResults, resources };
}

export async function deleteScimUser(input: {
  organizationId: string;
  scimUserId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const mapping = await tx.organizationScimUser.findFirst({
      where: { id: input.scimUserId, organizationId: input.organizationId },
      select: {
        id: true,
        userId: true,
        organization: { select: { environmentId: true } },
      },
    });

    if (!mapping) {
      throw new OrganizationScimError("SCIM user not found.", "NOT_FOUND");
    }

    await syncOrganizationMembership(
      tx,
      mapping.organization.environmentId,
      input.organizationId,
      mapping.userId,
      false,
    );
    await tx.organizationScimUser.delete({ where: { id: mapping.id } });

    await writeOrganizationScimAudit(tx, {
      environmentId: mapping.organization.environmentId,
      organizationId: input.organizationId,
      action: "organization.scim.user.deleted",
      metadata: { scimUserId: mapping.id, userId: mapping.userId },
    });

    return { id: mapping.id, deleted: true };
  });
}
