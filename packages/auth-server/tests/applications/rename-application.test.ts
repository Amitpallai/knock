import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    application: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    workspaceMember: {
      findUnique: vi.fn(),
    },
  };

  const prisma = {
    $transaction: vi.fn(),
  };

  return { prisma, tx };
});

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

import { renameApplication } from "../../src/applications/rename-application";

const application = {
  id: "app_123",
  workspaceId: "workspace_123",
};

const renamedApplication = {
  id: "app_123",
  name: "Updated Application",
  slug: "original-slug",
  workspaceId: "workspace_123",
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

function configureAuthorizedApplication(role = "OWNER") {
  mocks.tx.application.findFirst.mockResolvedValue(application);
  mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });
  mocks.tx.application.update.mockResolvedValue(renamedApplication);

  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

describe("renameApplication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureAuthorizedApplication();
  });

  it("rejects missing or blank user and application IDs before starting a transaction", async () => {
    const invalidInputs = [
      { userId: "", applicationId: "app_123", name: "New Name" },
      { userId: "   ", applicationId: "app_123", name: "New Name" },
      { userId: "user_123", applicationId: "", name: "New Name" },
      { userId: "user_123", applicationId: "   ", name: "New Name" },
    ];

    for (const input of invalidInputs) {
      await expect(renameApplication(input)).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
    }

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.tx.application.update).not.toHaveBeenCalled();
  });

  it.each(["", " ", "A", "A".repeat(81)])(
    "rejects an invalid application name: %s",
    async (name) => {
      await expect(
        renameApplication({
          userId: "user_123",
          applicationId: "app_123",
          name,
        }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it("returns NOT_FOUND when the application is not accessible to the user", async () => {
    mocks.tx.application.findFirst.mockResolvedValue(null);

    await expect(
      renameApplication({
        userId: "user_123",
        applicationId: "app_123",
        name: "New Name",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.workspaceMember.findUnique).not.toHaveBeenCalled();
    expect(mocks.tx.application.update).not.toHaveBeenCalled();
  });

  it("scopes the application lookup through the requesting user's workspace membership", async () => {
    await renameApplication({
      userId: "user_123",
      applicationId: "app_123",
      name: "New Name",
    });

    expect(mocks.tx.application.findFirst).toHaveBeenCalledWith({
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
      select: {
        id: true,
        workspaceId: true,
      },
    });
  });

  it("returns NOT_FOUND when workspace membership is missing", async () => {
    mocks.tx.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      renameApplication({
        userId: "user_123",
        applicationId: "app_123",
        name: "New Name",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.application.update).not.toHaveBeenCalled();
  });

  it.each(["VIEWER", "BILLING"])(
    "rejects the %s role and does not rename the application",
    async (role) => {
      mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });

      await expect(
        renameApplication({
          userId: "user_123",
          applicationId: "app_123",
          name: "New Name",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.tx.application.update).not.toHaveBeenCalled();
    },
  );

  it.each(["OWNER", "ADMIN", "DEVELOPER"])(
    "allows the %s role to rename the application",
    async (role) => {
      configureAuthorizedApplication(role);

      await expect(
        renameApplication({
          userId: "user_123",
          applicationId: "app_123",
          name: "Updated Application",
        }),
      ).resolves.toEqual(renamedApplication);

      expect(mocks.tx.workspaceMember.findUnique).toHaveBeenCalledWith({
        where: {
          workspaceId_userId: {
            workspaceId: "workspace_123",
            userId: "user_123",
          },
        },
        select: {
          role: true,
        },
      });

      expect(mocks.tx.application.update).toHaveBeenCalledWith({
        where: {
          id: "app_123",
        },
        data: {
          name: "Updated Application",
        },
        select: {
          id: true,
          name: true,
          slug: true,
          workspaceId: true,
          updatedAt: true,
        },
      });
    },
  );

  it("trims user ID, application ID, and application name before querying", async () => {
    await renameApplication({
      userId: "  user_123  ",
      applicationId: "  app_123  ",
      name: "  Updated Application  ",
    });

    expect(mocks.tx.application.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "app_123",
          workspace: {
            members: {
              some: {
                userId: "user_123",
              },
            },
          },
        }),
      }),
    );

    expect(mocks.tx.application.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: "Updated Application",
        },
      }),
    );
  });

  it("performs lookup, authorization, and update inside a Prisma transaction", async () => {
    await renameApplication({
      userId: "user_123",
      applicationId: "app_123",
      name: "New Name",
    });

    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.tx.application.findFirst).toHaveBeenCalledTimes(1);
    expect(mocks.tx.workspaceMember.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.tx.application.update).toHaveBeenCalledTimes(1);
  });

  it("does not change the application ID or slug when renaming", async () => {
    const result = await renameApplication({
      userId: "user_123",
      applicationId: "app_123",
      name: "Updated Application",
    });

    expect(result).toEqual(renamedApplication);
    expect(result.id).toBe("app_123");
    expect(result.slug).toBe("original-slug");
  });
});