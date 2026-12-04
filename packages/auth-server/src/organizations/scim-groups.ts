import { prisma } from "database";
import {
  OrganizationScimError,
  writeOrganizationScimAudit,
} from "./scim";

type ScimGroupMember = {
  value: string;
  display?: string;
};

function validateInput(input: {
  externalId: string;
  displayName: string;
  members: ScimGroupMember[];
}) {
  if (
    typeof input.externalId !== "string" ||
    !input.externalId.trim() ||
    input.externalId.length > 255 ||
    typeof input.displayName !== "string" ||
    !input.displayName.trim() ||
    input.displayName.length > 200 ||
    !Array.isArray(input.members) ||
    input.members.length > 10_000 ||
    input.members.some(
      (member) =>
        !member ||
        typeof member.value !== "string" ||
        !member.value.trim() ||
        member.value.length > 128,
    )
  ) {
    throw new OrganizationScimError(
      "The SCIM group resource is invalid.",
      "INVALID_INPUT",
    );
  }

  const memberIds = input.members.map((member) => member.value.trim());
  if (new Set(memberIds).size !== memberIds.length) {
    throw new OrganizationScimError(
      "The SCIM group contains duplicate members.",
      "INVALID_INPUT",
    );
  }

  return {
    externalId: input.externalId.trim(),
    displayName: input.displayName.trim(),
    memberIds,
  };
}

async function setMembers(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  organizationId: string,
  groupId: string,
  memberIds: string[],
) {
  if (memberIds.length > 0) {
    const users = await tx.organizationScimUser.findMany({
      where: {
        organizationId,
        id: { in: memberIds },
        active: true,
      },
      select: { id: true },
    });

    if (users.length !== memberIds.length) {
      throw new OrganizationScimError(
        "Every SCIM group member must be an active user in this organization.",
        "INVALID_INPUT",
      );
    }
  }

  await tx.organizationScimGroupMember.deleteMany({ where: { groupId } });

  if (memberIds.length > 0) {
    await tx.organizationScimGroupMember.createMany({
      data: memberIds.map((scimUserId) => ({ groupId, scimUserId })),
    });
  }
}

const groupSelect = {
  id: true,
  externalId: true,
  displayName: true,
  createdAt: true,
  updatedAt: true,
  members: {
    select: {
      scimUser: {
        select: {
          id: true,
          user: {
            select: {
              email: true,
              username: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      },
    },
  },
} as const;

export async function provisionScimGroup(input: {
  organizationId: string;
  externalId: string;
  displayName: string;
  members: ScimGroupMember[];
}) {
  const normalized = validateInput(input);

  return prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({
      where: { id: input.organizationId },
      select: { environmentId: true },
    });
    if (!organization) {
      throw new OrganizationScimError("Organization not found.", "NOT_FOUND");
    }

    const existing = await tx.organizationScimGroup.findUnique({
      where: {
        organizationId_externalId: {
          organizationId: input.organizationId,
          externalId: normalized.externalId,
        },
      },
      select: { id: true },
    });

    const group = existing
      ? await tx.organizationScimGroup.update({
          where: { id: existing.id },
          data: { displayName: normalized.displayName },
          select: { id: true },
        })
      : await tx.organizationScimGroup.create({
          data: {
            organizationId: input.organizationId,
            externalId: normalized.externalId,
            displayName: normalized.displayName,
          },
          select: { id: true },
        });

    await setMembers(tx, input.organizationId, group.id, normalized.memberIds);

    await writeOrganizationScimAudit(tx, {
      environmentId: organization.environmentId,
      organizationId: input.organizationId,
      action: existing
        ? "organization.scim.group.updated"
        : "organization.scim.group.provisioned",
      metadata: {
        groupId: group.id,
        memberCount: normalized.memberIds.length,
      },
    });

    return tx.organizationScimGroup.findUniqueOrThrow({
      where: { id: group.id },
      select: groupSelect,
    });
  });
}

export async function getScimGroup(input: {
  organizationId: string;
  groupId: string;
}) {
  const group = await prisma.organizationScimGroup.findFirst({
    where: { id: input.groupId, organizationId: input.organizationId },
    select: groupSelect,
  });

  if (!group) {
    throw new OrganizationScimError("SCIM group not found.", "NOT_FOUND");
  }

  return group;
}

export async function listScimGroups(input: {
  organizationId: string;
  startIndex: number;
  count: number;
  filter?: { externalId?: string; displayName?: string };
}) {
  const where = {
    organizationId: input.organizationId,
    ...(input.filter?.externalId
      ? { externalId: input.filter.externalId }
      : {}),
    ...(input.filter?.displayName
      ? { displayName: input.filter.displayName }
      : {}),
  };
  const [totalResults, resources] = await prisma.$transaction([
    prisma.organizationScimGroup.count({ where }),
    prisma.organizationScimGroup.findMany({
      where,
      orderBy: { createdAt: "asc" },
      skip: input.startIndex - 1,
      take: input.count,
      select: groupSelect,
    }),
  ]);

  return { totalResults, resources };
}

export async function deleteScimGroup(input: {
  organizationId: string;
  groupId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const group = await tx.organizationScimGroup.findFirst({
      where: { id: input.groupId, organizationId: input.organizationId },
      select: {
        id: true,
        organization: { select: { environmentId: true } },
      },
    });

    if (!group) {
      throw new OrganizationScimError("SCIM group not found.", "NOT_FOUND");
    }

    await tx.organizationScimGroup.delete({ where: { id: group.id } });

    await writeOrganizationScimAudit(tx, {
      environmentId: group.organization.environmentId,
      organizationId: input.organizationId,
      action: "organization.scim.group.deleted",
      metadata: { groupId: group.id },
    });

    return { id: input.groupId, deleted: true };
  });
}

export type { ScimGroupMember };
