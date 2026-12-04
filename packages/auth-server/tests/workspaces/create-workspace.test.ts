import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    workspace: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    workspaceMember: {
      create: vi.fn(),
    },
  };

  const prisma = {
    $transaction: vi.fn(),
  };

  return { tx, prisma };
});

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

import {
  createWorkspace,
  WorkspaceCreationError,
} from "../../src/workspaces/create-workspace";

function configureTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

describe("createWorkspace", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    configureTransaction();

    mocks.tx.workspace.findUnique.mockResolvedValue(null);
    mocks.tx.workspace.create.mockResolvedValue({
      id: "workspace_123",
      name: "My Company",
      slug: "my-company",
      createdAt: new Date(),
    });
    mocks.tx.workspaceMember.create.mockResolvedValue({});
  });

  it("rejects invalid names before opening a transaction", async () => {
    await expect(
      createWorkspace({ userId: "user_123", name: "x" }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("creates a workspace and assigns its creator OWNER", async () => {
    const result = await createWorkspace({
      userId: "user_123",
      name: "My Company",
    });

    expect(result).toMatchObject({
      id: "workspace_123",
      name: "My Company",
      slug: "my-company",
      role: "OWNER",
    });

    expect(mocks.tx.workspaceMember.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "workspace_123",
        userId: "user_123",
        role: "OWNER",
      },
    });
  });

  it("generates a unique slug when the base slug already exists", async () => {
    mocks.tx.workspace.findUnique
      .mockResolvedValueOnce({ id: "existing" })
      .mockResolvedValueOnce(null);

    await createWorkspace({
      userId: "user_123",
      name: "My Company",
    });

    expect(mocks.tx.workspace.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: "My Company",
          slug: "my-company-2",
        },
      }),
    );
  });

  it("does not create membership if workspace creation fails", async () => {
    mocks.tx.workspace.create.mockRejectedValue(new Error("Database error"));

    await expect(
      createWorkspace({
        userId: "user_123",
        name: "My Company",
      }),
    ).rejects.toThrow("Database error");

    expect(mocks.tx.workspaceMember.create).not.toHaveBeenCalled();
  });

  it("rejects names that contain no usable slug characters", async () => {
    await expect(
      createWorkspace({
        userId: "user_123",
        name: "!!!",
      }),
    ).rejects.toBeInstanceOf(WorkspaceCreationError);
  });
});
