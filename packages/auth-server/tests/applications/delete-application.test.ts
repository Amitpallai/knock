import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    application: {
      findFirst: vi.fn(),
      delete: vi.fn(),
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

import { deleteApplication } from "../../src/applications/delete-application";

const application = {
  id: "app_123",
  name: "My Application",
  workspaceId: "workspace_123",
};

function configureAuthorizedApplication(role = "OWNER") {
  mocks.tx.application.findFirst.mockResolvedValue(application);
  mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });
  mocks.tx.application.delete.mockResolvedValue({ id: "app_123" });

  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

const validInput = {
  userId: "user_123",
  applicationId: "app_123",
  confirmationName: "My Application",
};

describe("deleteApplication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureAuthorizedApplication();
  });

  it("rejects missing or blank IDs before starting a transaction", async () => {
    const invalidInputs = [
      { ...validInput, userId: "" },
      { ...validInput, userId: "   " },
      { ...validInput, applicationId: "" },
      { ...validInput, applicationId: "   " },
    ];

    for (const input of invalidInputs) {
      await expect(deleteApplication(input)).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
    }

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.tx.application.delete).not.toHaveBeenCalled();
  });

  it.each(["", " ", "A", "A".repeat(81)])(
    "rejects an invalid confirmation name: %s",
    async (confirmationName) => {
      await expect(
        deleteApplication({
          ...validInput,
          confirmationName,
        }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it("returns NOT_FOUND when the application is not accessible", async () => {
    mocks.tx.application.findFirst.mockResolvedValue(null);

    await expect(
      deleteApplication(validInput),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.workspaceMember.findUnique).not.toHaveBeenCalled();
    expect(mocks.tx.application.delete).not.toHaveBeenCalled();
  });

  it("scopes the application lookup through workspace membership", async () => {
    await deleteApplication(validInput);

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
        name: true,
        workspaceId: true,
      },
    });
  });

  it("returns NOT_FOUND when workspace membership is missing", async () => {
    mocks.tx.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      deleteApplication(validInput),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.application.delete).not.toHaveBeenCalled();
  });

  it.each(["ADMIN", "DEVELOPER", "BILLING", "VIEWER"])(
    "rejects the %s role",
    async (role) => {
      configureAuthorizedApplication(role);

      await expect(
        deleteApplication(validInput),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.tx.application.delete).not.toHaveBeenCalled();
    },
  );

  it("allows the OWNER to delete an application with exact name confirmation", async () => {
    await expect(
      deleteApplication(validInput),
    ).resolves.toEqual({
      id: "app_123",
      name: "My Application",
      deleted: true,
    });

    expect(mocks.tx.application.delete).toHaveBeenCalledWith({
      where: {
        id: "app_123",
      },
    });
  });

  it("rejects a confirmation name that does not match", async () => {
    await expect(
      deleteApplication({
        ...validInput,
        confirmationName: "Another Application",
      }),
    ).rejects.toMatchObject({
      code: "CONFIRMATION_MISMATCH",
    });

    expect(mocks.tx.application.delete).not.toHaveBeenCalled();
  });

  it("requires exact case-sensitive confirmation", async () => {
    await expect(
      deleteApplication({
        ...validInput,
        confirmationName: "my application",
      }),
    ).rejects.toMatchObject({
      code: "CONFIRMATION_MISMATCH",
    });

    expect(mocks.tx.application.delete).not.toHaveBeenCalled();
  });

  it("trims IDs and confirmation name before querying", async () => {
    await deleteApplication({
      userId: "  user_123  ",
      applicationId: "  app_123  ",
      confirmationName: "  My Application  ",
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

    expect(mocks.tx.application.delete).toHaveBeenCalledWith({
      where: { id: "app_123" },
    });
  });

  it("performs lookup, authorization, confirmation, and deletion inside one transaction", async () => {
    await deleteApplication(validInput);

    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.tx.application.findFirst).toHaveBeenCalledTimes(1);
    expect(mocks.tx.workspaceMember.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.tx.application.delete).toHaveBeenCalledTimes(1);
  });

  it("checks owner authorization before checking the confirmation name", async () => {
    configureAuthorizedApplication("ADMIN");

    await expect(
      deleteApplication({
        ...validInput,
        confirmationName: "Wrong Name",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.tx.application.delete).not.toHaveBeenCalled();
  });
});