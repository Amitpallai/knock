import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";

export type ListCustomerOrganizationsInput = {
  userId: string;
  environmentId: string;
  page?: number;
  pageSize?: number;
  search?: string;
};

export class OrganizationDirectoryError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN",
  ) {
    super(message);
    this.name = "OrganizationDirectoryError";
  }
}

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_SEARCH_LENGTH = 200;

export async function listCustomerOrganizations(
  input: ListCustomerOrganizationsInput,
) {
  const userId = input.userId?.trim();
  const environmentId = input.environmentId?.trim();
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? DEFAULT_PAGE_SIZE;
  const search = input.search?.trim() ?? "";

  if (
    !userId ||
    !environmentId ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > MAX_PAGE_SIZE ||
    search.length > MAX_SEARCH_LENGTH
  ) {
    throw new OrganizationDirectoryError(
      "Invalid organization directory input.",
      "INVALID_INPUT",
    );
  }

  const environment = await prisma.environment.findFirst({
    where: {
      id: environmentId,
      application: {
        workspace: {
          members: {
            some: { userId },
          },
        },
      },
    },
    select: {
      id: true,
      type: true,
      application: {
        select: {
          id: true,
          name: true,
          workspace: {
            select: {
              members: {
                where: { userId },
                select: { role: true },
                take: 1,
              },
            },
          },
        },
      },
    },
  });

  if (!environment) {
    throw new OrganizationDirectoryError(
      "Environment not found.",
      "NOT_FOUND",
    );
  }

  const role = environment.application.workspace.members[0]?.role;

  if (
    (role !== "OWNER" && role !== "ADMIN") ||
    !hasWorkspacePermission(role, "organizations.read")
  ) {
    throw new OrganizationDirectoryError(
      "You do not have permission to read customer organizations.",
      "FORBIDDEN",
    );
  }

  const where = {
    environmentId,
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { slug: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const [organizations, total] = await Promise.all([
    prisma.organization.findMany({
      where,
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            members: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.organization.count({ where }),
  ]);

  return {
    environment: {
      id: environment.id,
      type: environment.type,
      applicationId: environment.application.id,
      applicationName: environment.application.name,
    },
    organizations: organizations.map((organization) => ({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      createdAt: organization.createdAt,
      updatedAt: organization.updatedAt,
      memberCount: organization._count.members,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
      hasNextPage: page * pageSize < total,
      hasPreviousPage: page > 1,
    },
  };
}
