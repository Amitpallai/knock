import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    workspace: {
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

import {
  renameWorkspace,
  RenameWorkspaceError,
} from "../../src/workspaces/rename-workspace";

const renamedWorkspace = {
  id: "workspace_123",
  name: "Updated Workspace",
  slug: "original-workspace-slug",
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

function configureAuthorizedWorkspace(role = "OWNER") {
  mocks.tx.workspace.findFirst.mockResolvedValue({ id: "workspace_123" });
  mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });
  mocks.tx.workspace.update.mockResolvedValue(renamedWorkspace);

  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

describe("renameWorkspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    configureAuthorizedWorkspace();
  });

  it("rejects missing IDs and invalid names before opening a transaction", async () => {
    const invalidInputs = [
      { userId: "", workspaceId: "workspace_123", name: "New Name" },
      { userId: "user_123", workspaceId: "", name: "New Name" },
      { userId: "user_123", workspaceId: "workspace_123", name: " " },
      { userId: "user_123", workspaceId: "workspace_123", name: "A" },
      { userId: "user_123", workspaceId: "workspace_123", name: "A".repeat(81) },
    ];

    for (const input of invalidInputs) {
      await expect(renameWorkspace(input)).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
    }

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when the workspace is not accessible", async () => {
    mocks.tx.workspace.findFirst.mockResolvedValue(null);

    await expect(
      renameWorkspace({
        userId: "user_123",
        workspaceId: "workspace_123",
        name: "New Name",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.workspaceMember.findUnique).not.toHaveBeenCalled();
    expect(mocks.tx.workspace.update).not.toHaveBeenCalled();
  });

  it("scopes workspace lookup to the requesting user's membership", async () => {
    await renameWorkspace({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "New Name",
    });

    expect(mocks.tx.workspace.findFirst).toHaveBeenCalledWith({
      where: {
        id: "workspace_123",
        members: {
          some: { userId: "user_123" },
        },
      },
      select: { id: true },
    });
  });

  it("returns NOT_FOUND when membership is missing", async () => {
    mocks.tx.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      renameWorkspace({
        userId: "user_123",
        workspaceId: "workspace_123",
        name: "New Name",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.workspace.update).not.toHaveBeenCalled();
  });

  it.each(["ADMIN", "DEVELOPER", "BILLING", "VIEWER"])(
    "rejects the %s role",
    async (role) => {
      mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });

      await expect(
        renameWorkspace({
          userId: "user_123",
          workspaceId: "workspace_123",
          name: "New Name",
        }),
      ).rejects.toBeInstanceOf(RenameWorkspaceError);

      await expect(
        renameWorkspace({
          userId: "user_123",
          workspaceId: "workspace_123",
          name: "Another Name",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.tx.workspace.update).not.toHaveBeenCalled();
    },
  );

  it("allows the OWNER to rename the workspace", async () => {
    const result = await renameWorkspace({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "Updated Workspace",
    });

    expect(result).toEqual(renamedWorkspace);
    expect(mocks.tx.workspace.update).toHaveBeenCalledWith({
      where: { id: "workspace_123" },
      data: { name: "Updated Workspace" },
      select: {
        id: true,
        name: true,
        slug: true,
        updatedAt: true,
      },
    });
  });

  it("trims the user ID, workspace ID, and name", async () => {
    await renameWorkspace({
      userId: " user_123 ",
      workspaceId: " workspace_123 ",
      name: " Updated Workspace ",
    });

    expect(mocks.tx.workspace.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { name: "Updated Workspace" },
      }),
    );
  });

  it("does not change the workspace ID or slug", async () => {
    const result = await renameWorkspace({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "Updated Workspace",
    });

    expect(result.id).toBe("workspace_123");
    expect(result.slug).toBe("original-workspace-slug");
  });

  it("performs lookup, authorization, and update inside one transaction", async () => {
    await renameWorkspace({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "Updated Workspace",
    });

    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.tx.workspace.findFirst).toHaveBeenCalledTimes(1);
    expect(mocks.tx.workspaceMember.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.tx.workspace.update).toHaveBeenCalledTimes(1);
  });
});
