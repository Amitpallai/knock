import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environmentFindFirst: vi.fn(),
  organizationFindMany: vi.fn(),
  organizationCount: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    environment: {
      findFirst: mocks.environmentFindFirst,
    },
    organization: {
      findMany: mocks.organizationFindMany,
      count: mocks.organizationCount,
    },
  },
}));

import {
  listCustomerOrganizations,
  OrganizationDirectoryError,
} from "../../src/organizations/organization-directory";

const environment = {
  id: "env_123",
  type: "DEVELOPMENT",
  application: {
    id: "app_123",
    name: "Test Application",
    workspace: {
      members: [{ role: "OWNER" }],
    },
  },
};

const baseInput = {
  userId: "platform_user_123",
  environmentId: "env_123",
};

describe("Customer organization directory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.environmentFindFirst.mockResolvedValue(environment);
    mocks.organizationFindMany.mockResolvedValue([]);
    mocks.organizationCount.mockResolvedValue(0);
  });

  it("rejects invalid IDs and pagination before database access", async () => {
    await expect(
      listCustomerOrganizations({ ...baseInput, userId: " " }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      listCustomerOrganizations({ ...baseInput, page: 0 }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      listCustomerOrganizations({ ...baseInput, pageSize: 101 }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      listCustomerOrganizations({ ...baseInput, search: "x".repeat(201) }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("scopes environment access to workspace membership", async () => {
    await listCustomerOrganizations(baseInput);

    expect(mocks.environmentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "env_123",
          application: {
            workspace: {
              members: {
                some: { userId: "platform_user_123" },
              },
            },
          },
        },
      }),
    );
  });

  it("rejects environments outside the platform user's workspace", async () => {
    mocks.environmentFindFirst.mockResolvedValue(null);

    await expect(
      listCustomerOrganizations(baseInput),
    ).rejects.toBeInstanceOf(OrganizationDirectoryError);

    expect(mocks.organizationFindMany).not.toHaveBeenCalled();
    expect(mocks.organizationCount).not.toHaveBeenCalled();
  });

  it.each(["DEVELOPER", "BILLING", "VIEWER"])(
    "prevents %s members from reading customer organizations",
    async (role) => {
      mocks.environmentFindFirst.mockResolvedValue({
        ...environment,
        application: {
          ...environment.application,
          workspace: { members: [{ role }] },
        },
      });

      await expect(
        listCustomerOrganizations(baseInput),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.organizationFindMany).not.toHaveBeenCalled();
      expect(mocks.organizationCount).not.toHaveBeenCalled();
    },
  );

  it("allows owners and admins to list customer organizations", async () => {
    for (const role of ["OWNER", "ADMIN"]) {
      mocks.environmentFindFirst.mockResolvedValue({
        ...environment,
        application: {
          ...environment.application,
          workspace: { members: [{ role }] },
        },
      });

      await expect(
        listCustomerOrganizations(baseInput),
      ).resolves.toMatchObject({
        environment: {
          id: "env_123",
          applicationId: "app_123",
        },
        organizations: [],
        pagination: {
          page: 1,
          pageSize: 25,
          total: 0,
          totalPages: 0,
        },
      });
    }
  });

  it("searches organization names and slugs within the selected environment", async () => {
    await listCustomerOrganizations({
      ...baseInput,
      search: "  acme  ",
    });

    expect(mocks.organizationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environmentId: "env_123",
          OR: [
            { name: { contains: "acme", mode: "insensitive" } },
            { slug: { contains: "acme", mode: "insensitive" } },
          ],
        },
      }),
    );
  });

  it("returns member counts and safe organization fields", async () => {
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const updatedAt = new Date("2026-01-02T00:00:00.000Z");

    mocks.organizationFindMany.mockResolvedValue([
      {
        id: "org_123",
        name: "Acme",
        slug: "acme",
        createdAt,
        updatedAt,
        _count: { members: 4 },
      },
    ]);
    mocks.organizationCount.mockResolvedValue(1);

    await expect(
      listCustomerOrganizations(baseInput),
    ).resolves.toMatchObject({
      organizations: [
        {
          id: "org_123",
          name: "Acme",
          slug: "acme",
          memberCount: 4,
          createdAt,
          updatedAt,
        },
      ],
      pagination: {
        total: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
  });

  it("uses bounded pagination and counts only matching organizations", async () => {
    await listCustomerOrganizations({
      ...baseInput,
      page: 2,
      pageSize: 10,
    });

    expect(mocks.organizationFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        orderBy: { createdAt: "desc" },
      }),
    );

    expect(mocks.organizationCount).toHaveBeenCalledWith({
      where: { environmentId: "env_123" },
    });
  });
});
