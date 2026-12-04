import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  applicationFindFirst: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    application: {
      findFirst: mocks.applicationFindFirst,
    },
  },
}));

import {
  getApplicationDetails,
  GetApplicationError,
} from "../../src/applications/get-application-details";

const application = {
  id: "app_123",
  name: "Test Application",
  slug: "test-application",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-02T00:00:00.000Z"),
  workspace: {
    id: "workspace_123",
    name: "Test Workspace",
    slug: "test-workspace",
    members: [{ role: "OWNER" }],
  },
  environments: [],
};

describe("getApplicationDetails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.applicationFindFirst.mockResolvedValue(application);
  });

  it("rejects missing or blank user and application IDs", async () => {
    const invalidInputs = [
      { userId: "", applicationId: "app_123" },
      { userId: " ", applicationId: "app_123" },
      { userId: "user_123", applicationId: "" },
      { userId: "user_123", applicationId: " " },
    ];

    for (const input of invalidInputs) {
      await expect(getApplicationDetails(input)).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
    }

    expect(mocks.applicationFindFirst).not.toHaveBeenCalled();
  });

  it("returns application details and the requesting user's OWNER role", async () => {
    const result = await getApplicationDetails({
      userId: "user_123",
      applicationId: "app_123",
    });

    expect(result.currentUserRole).toBe("OWNER");
    expect(result.workspace).toEqual({
      id: "workspace_123",
      name: "Test Workspace",
      slug: "test-workspace",
    });
    expect(result.environments).toEqual([]);
    expect(result.name).toBe("Test Application");
  });

  it.each(["ADMIN", "DEVELOPER", "BILLING", "VIEWER"])(
    "returns the requesting user's %s role",
    async (role) => {
      mocks.applicationFindFirst.mockResolvedValue({
        ...application,
        workspace: {
          ...application.workspace,
          members: [{ role }],
        },
      });

      const result = await getApplicationDetails({
        userId: "user_123",
        applicationId: "app_123",
      });

      expect(result.currentUserRole).toBe(role);
    },
  );

  it("returns null role if the membership relation is unexpectedly empty", async () => {
    mocks.applicationFindFirst.mockResolvedValue({
      ...application,
      workspace: {
        ...application.workspace,
        members: [],
      },
    });

    const result = await getApplicationDetails({
      userId: "user_123",
      applicationId: "app_123",
    });

    expect(result.currentUserRole).toBeNull();
  });

  it("scopes the application lookup to the requesting user's workspace membership", async () => {
    await getApplicationDetails({
      userId: "user_123",
      applicationId: "app_123",
    });

    expect(mocks.applicationFindFirst).toHaveBeenCalledWith({
      where: {
        id: "app_123",
        workspace: {
          members: {
            some: {
              userId: "user_123",
            },
          },
        },
      },
      select: expect.objectContaining({
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
            members: {
              where: {
                userId: "user_123",
              },
              select: {
                role: true,
              },
              take: 1,
            },
          },
        },
      }),
    });
  });

  it("returns NOT_FOUND when the application is not accessible", async () => {
    mocks.applicationFindFirst.mockResolvedValue(null);

    await expect(
      getApplicationDetails({
        userId: "user_123",
        applicationId: "app_123",
      }),
    ).rejects.toBeInstanceOf(GetApplicationError);

    await expect(
      getApplicationDetails({
        userId: "user_123",
        applicationId: "app_123",
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("trims user and application IDs before querying", async () => {
    await getApplicationDetails({
      userId: " user_123 ",
      applicationId: " app_123 ",
    });

    expect(mocks.applicationFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "app_123",
          workspace: {
            members: {
              some: {
                userId: "user_123",
              },
            },
          },
        },
      }),
    );
  });
});
