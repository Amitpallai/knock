import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    workspaceMember: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    workspaceInvitation: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    platformUser: {
      findUnique: vi.fn(),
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
  acceptWorkspaceInvitation,
  createWorkspaceInvitation,
  removeWorkspaceMember,
  updateWorkspaceMemberRole,
  WorkspaceMemberError,
} from "../../src/workspaces/members";

const baseInput = {
  userId: "user_owner",
  workspaceId: "workspace_123",
};

function configureTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

function configureManager(role = "OWNER") {
  mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });
}

describe("workspace member management", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    configureTransaction();
  });

  describe("createWorkspaceInvitation", () => {
    it("rejects invalid email before starting a transaction", async () => {
      await expect(
        createWorkspaceInvitation({
          ...baseInput,
          email: "not-an-email",
          role: "DEVELOPER",
        }),
      ).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    });

    it("rejects a user without member-management permission", async () => {
      configureManager("VIEWER");

      await expect(
        createWorkspaceInvitation({
          ...baseInput,
          email: "developer@example.com",
          role: "DEVELOPER",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    });

    it("prevents admins from inviting other admins", async () => {
      configureManager("ADMIN");

      await expect(
        createWorkspaceInvitation({
          ...baseInput,
          email: "admin@example.com",
          role: "ADMIN",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      expect(mocks.tx.platformUser.findUnique).not.toHaveBeenCalled();
    });

    it("creates an invitation with a hashed token and seven-day expiry", async () => {
      configureManager("OWNER");

      mocks.tx.platformUser.findUnique.mockResolvedValue(null);
      mocks.tx.workspaceInvitation.findFirst.mockResolvedValue(null);
      mocks.tx.workspaceInvitation.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          id: "invitation_123",
          email: data.email,
          role: data.role,
          expiresAt: data.expiresAt,
          createdAt: new Date(),
        }),
      );

      const before = Date.now();

      const result = await createWorkspaceInvitation({
        ...baseInput,
        email: " Developer@Example.com ",
        role: "DEVELOPER",
      });

      const after = Date.now();
      const createCall =
        mocks.tx.workspaceInvitation.create.mock.calls[0][0];

      expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(createCall.data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
      expect(createCall.data.tokenHash).not.toBe(result.token);
      expect(createCall.data.email).toBe("developer@example.com");
      expect(createCall.data.normalizedEmail).toBe("developer@example.com");

      const expiry = new Date(createCall.data.expiresAt as Date).getTime();

      expect(expiry).toBeGreaterThanOrEqual(
        before + 7 * 24 * 60 * 60 * 1000,
      );
      expect(expiry).toBeLessThanOrEqual(
        after + 7 * 24 * 60 * 60 * 1000,
      );
    });

    it("rejects an existing pending invitation", async () => {
      configureManager("OWNER");

      mocks.tx.platformUser.findUnique.mockResolvedValue(null);
      mocks.tx.workspaceInvitation.findFirst.mockResolvedValue({
        id: "existing_invitation",
        expiresAt: new Date(Date.now() + 60_000),
      });

      await expect(
        createWorkspaceInvitation({
          ...baseInput,
          email: "developer@example.com",
          role: "DEVELOPER",
        }),
      ).rejects.toMatchObject({
        code: "INVITATION_EXISTS",
      });

      expect(mocks.tx.workspaceInvitation.create).not.toHaveBeenCalled();
    });
  });

  describe("acceptWorkspaceInvitation", () => {
    it("rejects malformed invitation tokens before database access", async () => {
      await expect(
        acceptWorkspaceInvitation({
          userId: "user_123",
          token: "invalid",
        }),
      ).rejects.toMatchObject({
        code: "INVITATION_INVALID",
      });

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    });

    it("rejects an invitation when the signed-in user's email does not match", async () => {
      mocks.tx.platformUser.findUnique.mockResolvedValue({
        id: "user_123",
        normalizedEmail: "other@example.com",
      });

      mocks.tx.workspaceInvitation.findUnique.mockResolvedValue({
        id: "invitation_123",
        workspaceId: "workspace_123",
        normalizedEmail: "invited@example.com",
        role: "DEVELOPER",
        status: "PENDING",
        expiresAt: new Date(Date.now() + 60_000),
      });

      await expect(
        acceptWorkspaceInvitation({
          userId: "user_123",
          token: "a".repeat(43),
        }),
      ).rejects.toMatchObject({
        code: "EMAIL_MISMATCH",
      });

      expect(mocks.tx.workspaceInvitation.updateMany).not.toHaveBeenCalled();
      expect(mocks.tx.workspaceMember.create).not.toHaveBeenCalled();
    });

    it("rejects expired invitations", async () => {
      mocks.tx.platformUser.findUnique.mockResolvedValue({
        id: "user_123",
        normalizedEmail: "invited@example.com",
      });

      mocks.tx.workspaceInvitation.findUnique.mockResolvedValue({
        id: "invitation_123",
        workspaceId: "workspace_123",
        normalizedEmail: "invited@example.com",
        role: "DEVELOPER",
        status: "PENDING",
        expiresAt: new Date(Date.now() - 60_000),
      });

      await expect(
        acceptWorkspaceInvitation({
          userId: "user_123",
          token: "a".repeat(43),
        }),
      ).rejects.toMatchObject({
        code: "INVITATION_EXPIRED",
      });

      expect(mocks.tx.workspaceMember.create).not.toHaveBeenCalled();
    });

    it("creates membership after successfully claiming the invitation", async () => {
      mocks.tx.platformUser.findUnique.mockResolvedValue({
        id: "user_123",
        normalizedEmail: "invited@example.com",
      });

      mocks.tx.workspaceInvitation.findUnique.mockResolvedValue({
        id: "invitation_123",
        workspaceId: "workspace_123",
        normalizedEmail: "invited@example.com",
        role: "DEVELOPER",
        status: "PENDING",
        expiresAt: new Date(Date.now() + 60_000),
      });

      mocks.tx.workspaceInvitation.updateMany.mockResolvedValue({
        count: 1,
      });

      mocks.tx.workspaceMember.create.mockResolvedValue({
        id: "membership_123",
        workspaceId: "workspace_123",
        userId: "user_123",
        role: "DEVELOPER",
        createdAt: new Date(),
      });

      const result = await acceptWorkspaceInvitation({
        userId: "user_123",
        token: "a".repeat(43),
      });

      expect(result.userId).toBe("user_123");
      expect(result.workspaceId).toBe("workspace_123");
      expect(mocks.tx.workspaceInvitation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: "PENDING",
          }),
          data: expect.objectContaining({
            status: "ACCEPTED",
          }),
        }),
      );
      expect(mocks.tx.workspaceMember.create).toHaveBeenCalled();
    });

    it("rejects an invitation that another request already claimed", async () => {
      mocks.tx.platformUser.findUnique.mockResolvedValue({
        id: "user_123",
        normalizedEmail: "invited@example.com",
      });

      mocks.tx.workspaceInvitation.findUnique.mockResolvedValue({
        id: "invitation_123",
        workspaceId: "workspace_123",
        normalizedEmail: "invited@example.com",
        role: "DEVELOPER",
        status: "PENDING",
        expiresAt: new Date(Date.now() + 60_000),
      });

      mocks.tx.workspaceInvitation.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(
        acceptWorkspaceInvitation({
          userId: "user_123",
          token: "a".repeat(43),
        }),
      ).rejects.toMatchObject({
        code: "INVITATION_INVALID",
      });

      expect(mocks.tx.workspaceMember.create).not.toHaveBeenCalled();
    });
  });

  describe("updateWorkspaceMemberRole", () => {
    it("prevents users from changing their own role", async () => {
      await expect(
        updateWorkspaceMemberRole({
          userId: "user_123",
          workspaceId: "workspace_123",
          memberUserId: "user_123",
          role: "VIEWER",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    });

    it("prevents admins from promoting members to admin", async () => {
      configureManager("ADMIN");

      mocks.tx.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: "ADMIN" })
        .mockResolvedValueOnce({ role: "DEVELOPER" });

      await expect(
        updateWorkspaceMemberRole({
          userId: "user_owner",
          workspaceId: "workspace_123",
          memberUserId: "user_target",
          role: "ADMIN",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      expect(mocks.tx.workspaceMember.update).not.toHaveBeenCalled();
    });

    it("prevents changes to owner membership", async () => {
      configureManager("OWNER");

      mocks.tx.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: "OWNER" })
        .mockResolvedValueOnce({ role: "OWNER" });

      await expect(
        updateWorkspaceMemberRole({
          userId: "user_owner",
          workspaceId: "workspace_123",
          memberUserId: "user_target",
          role: "VIEWER",
        }),
      ).rejects.toMatchObject({
        code: "OWNER_PROTECTED",
      });

      expect(mocks.tx.workspaceMember.update).not.toHaveBeenCalled();
    });
  });

  describe("removeWorkspaceMember", () => {
    it("prevents users from removing themselves", async () => {
      await expect(
        removeWorkspaceMember({
          userId: "user_123",
          workspaceId: "workspace_123",
          memberUserId: "user_123",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    });

    it("prevents admins from removing other admins", async () => {
      configureManager("ADMIN");

      mocks.tx.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: "ADMIN" })
        .mockResolvedValueOnce({ role: "ADMIN" });

      await expect(
        removeWorkspaceMember({
          userId: "user_admin",
          workspaceId: "workspace_123",
          memberUserId: "other_admin",
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      expect(mocks.tx.workspaceMember.delete).not.toHaveBeenCalled();
    });

    it("prevents removal of the workspace owner", async () => {
      configureManager("OWNER");

      mocks.tx.workspaceMember.findUnique
        .mockResolvedValueOnce({ role: "OWNER" })
        .mockResolvedValueOnce({ role: "OWNER" });

      await expect(
        removeWorkspaceMember({
          userId: "user_owner",
          workspaceId: "workspace_123",
          memberUserId: "another_owner",
        }),
      ).rejects.toMatchObject({
        code: "OWNER_PROTECTED",
      });

      expect(mocks.tx.workspaceMember.delete).not.toHaveBeenCalled();
    });
  });
});
