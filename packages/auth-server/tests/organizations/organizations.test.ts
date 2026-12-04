import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    authUser: { findFirst: vi.fn() },
    authSession: { updateMany: vi.fn() },
    organization: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    auditLog: { create: vi.fn() },
    organizationMember: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
  };

  return { tx, prisma: { $transaction: vi.fn(), organizationMember: tx.organizationMember } };
});

vi.mock("database", () => ({ prisma: mocks.prisma }));

import {
  addOrganizationMember,
  createOrganization,
  deleteOrganization,
  getOrganization,
  listOrganizationMembers,
  listUserOrganizations,
  removeOrganizationMember,
  setActiveOrganization,
  updateOrganization,
  updateOrganizationMemberRole,
  transferOrganizationOwnership,
  OrganizationError,
} from "../../src/organizations/organizations";

function configureTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

const organization = {
  id: "org_123",
  environmentId: "env_123",
  name: "Acme",
  slug: "acme",
  requireVerifiedEmail: false,
  requireMfa: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

function manager(role = "OWNER") {
  mocks.tx.organizationMember.findUnique.mockResolvedValue({
    id: "membership_1",
    role,
  });
  mocks.tx.organizationMember.findFirst.mockResolvedValue({
    id: "membership_1",
    role,
    customRole: null,
  });
}

describe("organization services", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    configureTransaction();

    mocks.tx.authUser.findFirst.mockResolvedValue({ id: "user_123" });
    mocks.tx.organization.findUnique.mockResolvedValue(null);
    mocks.tx.organization.findFirst.mockResolvedValue(organization);
    mocks.tx.organization.create.mockResolvedValue(organization);
    mocks.tx.organization.update.mockResolvedValue(organization);
    mocks.tx.organization.delete.mockResolvedValue(organization);
    mocks.tx.organizationMember.findUnique.mockResolvedValue({
      id: "membership_1",
      role: "OWNER",
    });
    mocks.tx.organizationMember.findFirst.mockResolvedValue({
      id: "membership_1",
      role: "OWNER",
      customRole: null,
    });
    mocks.tx.organizationMember.create.mockResolvedValue({
      id: "membership_2",
      organizationId: "org_123",
      userId: "user_456",
      role: "MEMBER",
    });
    mocks.tx.organizationMember.findMany.mockResolvedValue([]);
    mocks.tx.organizationMember.updateMany.mockResolvedValue({ count: 1 });
    mocks.tx.organizationMember.update.mockResolvedValue({
      id: "membership_2",
      organizationId: "org_123",
      userId: "user_456",
      role: "ADMIN",
    });
    mocks.tx.organizationMember.delete.mockResolvedValue({
      id: "membership_2",
      userId: "user_456",
      role: "MEMBER",
    });
  });

  it("transfers ownership atomically", async () => {
    mocks.tx.organizationMember.findUnique.mockImplementation(
      async (args: { where: { organizationId_userId: { userId: string } } }) => ({
        id: `membership_${args.where.organizationId_userId.userId}`,
        role: args.where.organizationId_userId.userId === "user_123"
          ? "OWNER"
          : "MEMBER",
      }),
    );

    mocks.tx.organizationMember.update.mockResolvedValueOnce({
      id: "membership_user_456",
      organizationId: "org_123",
      userId: "user_456",
      role: "OWNER",
      createdAt: new Date(),
    });

    const result = await transferOrganizationOwnership({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      newOwnerUserId: "user_456",
    });

    expect(result).toMatchObject({
      organizationId: "org_123",
      previousOwnerUserId: "user_123",
      newOwner: { userId: "user_456", role: "OWNER" },
    });

    expect(mocks.tx.organizationMember.updateMany).toHaveBeenCalledWith({
      where: {
        organizationId: "org_123",
        userId: "user_123",
        role: "OWNER",
      },
      data: { role: "ADMIN" },
    });

    expect(mocks.tx.organizationMember.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId_userId: {
            organizationId: "org_123",
            userId: "user_456",
          },
        },
        data: { role: "OWNER" },
      }),
    );
  });

  it("rejects ownership transfer by an administrator", async () => {
    manager("ADMIN");

    await expect(transferOrganizationOwnership({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      newOwnerUserId: "user_456",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.tx.organizationMember.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a concurrent ownership transfer when the owner update affects no row", async () => {
    mocks.tx.organizationMember.updateMany.mockResolvedValue({ count: 0 });

    mocks.tx.organizationMember.findUnique.mockImplementation(
      async (args: { where: { organizationId_userId: { userId: string } } }) => ({
        id: `membership_${args.where.organizationId_userId.userId}`,
        role: args.where.organizationId_userId.userId === "user_123"
          ? "OWNER"
          : "MEMBER",
      }),
    );

    await expect(transferOrganizationOwnership({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      newOwnerUserId: "user_456",
    })).rejects.toMatchObject({ code: "OWNER_PROTECTED" });

    expect(mocks.tx.organizationMember.update).not.toHaveBeenCalled();
  });
  it("creates an organization and assigns its creator as owner", async () => {
    const result = await createOrganization({
      environmentId: "env_123",
      userId: "user_123",
      name: "Acme",
    });

    expect(result).toMatchObject({ id: "org_123", slug: "acme", role: "OWNER" });
    expect(mocks.tx.organizationMember.create).toHaveBeenCalledWith({
      data: { organizationId: "org_123", userId: "user_123", role: "OWNER" },
    });
  });

  it("rejects creation when the user is outside the environment", async () => {
    mocks.tx.authUser.findFirst.mockResolvedValue(null);

    await expect(createOrganization({
      environmentId: "env_123",
      userId: "user_123",
      name: "Acme",
    })).rejects.toMatchObject({ code: "USER_NOT_FOUND" });

    expect(mocks.tx.organization.create).not.toHaveBeenCalled();
  });

  it("generates a unique slug when the base slug is taken", async () => {
    mocks.tx.organization.findUnique
      .mockResolvedValueOnce({ id: "existing" })
      .mockResolvedValueOnce(null);

    await createOrganization({
      environmentId: "env_123",
      userId: "user_123",
      name: "Acme",
    });

    expect(mocks.tx.organization.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { environmentId: "env_123", name: "Acme", slug: "acme-2" },
      }),
    );
  });

  it("lists only organizations belonging to the requested environment", async () => {
    await listUserOrganizations({
      environmentId: "env_123",
      userId: "user_123",
    });

    expect(mocks.tx.organizationMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: "user_123",
          organization: { environmentId: "env_123" },
        },
      }),
    );
  });

  it("does not return an organization to a non-member", async () => {
    mocks.tx.organizationMember.findUnique.mockResolvedValue(null);

    await expect(getOrganization({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "outsider",
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects organization updates by non-managers", async () => {
    manager("MEMBER");

    await expect(updateOrganization({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      name: "New name",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.tx.organization.update).not.toHaveBeenCalled();
  });

  it("rejects duplicate organization slugs", async () => {
    manager();
    mocks.tx.organization.findUnique.mockResolvedValue({ id: "other_org" });

    await expect(updateOrganization({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      slug: "taken",
    })).rejects.toMatchObject({ code: "SLUG_CONFLICT" });
  });

  it("rejects adding a user from another environment", async () => {
    manager();
    mocks.tx.authUser.findFirst.mockResolvedValue(null);

    await expect(addOrganizationMember({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      memberUserId: "user_456",
    })).rejects.toMatchObject({ code: "USER_NOT_FOUND" });

    expect(mocks.tx.organizationMember.create).not.toHaveBeenCalled();
  });

  it("prevents administrators from adding other administrators", async () => {
    manager("ADMIN");

    await expect(addOrganizationMember({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      memberUserId: "user_456",
      role: "ADMIN",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("prevents changing an owner's role", async () => {
    manager("OWNER");
    mocks.tx.organizationMember.findUnique.mockResolvedValue({
      id: "owner_membership",
      role: "OWNER",
    });

    await expect(updateOrganizationMemberRole({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      memberUserId: "user_456",
      role: "MEMBER",
    })).rejects.toMatchObject({ code: "OWNER_PROTECTED" });
  });

  it("prevents removing an owner through member management", async () => {
    manager("OWNER");
    mocks.tx.organizationMember.findUnique.mockResolvedValue({
      id: "owner_membership",
      role: "OWNER",
    });

    await expect(removeOrganizationMember({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      memberUserId: "user_456",
    })).rejects.toMatchObject({ code: "OWNER_PROTECTED" });

    expect(mocks.tx.organizationMember.delete).not.toHaveBeenCalled();
  });

  it("clears removed members' active organization from their sessions", async () => {
    mocks.tx.organizationMember.findUnique.mockImplementation(
      async (args: { where: { organizationId_userId: { userId: string } } }) => ({
        id: args.where.organizationId_userId.userId === "user_123"
          ? "membership_1"
          : "membership_2",
        role: args.where.organizationId_userId.userId === "user_123"
          ? "OWNER"
          : "MEMBER",
      }),
    );
    mocks.tx.authSession.updateMany.mockResolvedValue({ count: 2 });

    await expect(removeOrganizationMember({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      memberUserId: "user_456",
    })).resolves.toMatchObject({
      userId: "user_456",
      role: "MEMBER",
    });

    expect(mocks.tx.authSession.updateMany).toHaveBeenCalledWith({
      where: {
        userId: "user_456",
        environmentId: "env_123",
        activeOrganizationId: "org_123",
      },
      data: { activeOrganizationId: null },
    });
  });
  it("allows only the organization owner to delete the organization", async () => {
    manager("ADMIN");

    await expect(deleteOrganization({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.tx.organization.delete).not.toHaveBeenCalled();
  });

  it("allows the organization owner to delete the organization", async () => {
    manager("OWNER");

    await expect(deleteOrganization({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
    })).resolves.toMatchObject({ id: "org_123", deleted: true });

    expect(mocks.tx.organization.delete).toHaveBeenCalledWith({
      where: { id: "org_123" },
    });
  });

  it("requires members.read permission to list organization members", async () => {
    mocks.tx.organizationMember.findFirst.mockResolvedValue({
      role: "MEMBER",
      customRole: { permissions: [] },
    });

    await expect(listOrganizationMembers({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects invalid organization names", async () => {
    await expect(createOrganization({
      environmentId: "env_123",
      userId: "user_123",
      name: "x",
    })).rejects.toBeInstanceOf(OrganizationError);

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });
});


describe("active organization service", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    configureTransaction();
    mocks.tx.organization.findFirst.mockResolvedValue(organization);
    mocks.tx.organizationMember.findFirst.mockResolvedValue({
      id: "membership_1",
      organization: { requireVerifiedEmail: false, requireMfa: false },
    });
    mocks.tx.authSession.updateMany.mockResolvedValue({ count: 1 });
  });

  it("sets an organization after verifying membership", async () => {
    await expect(setActiveOrganization({
      environmentId: "env_123",
      sessionId: "session_123",
      userId: "user_123",
      organizationId: "org_123",
    })).resolves.toEqual({ activeOrganizationId: "org_123" });

    expect(mocks.tx.organizationMember.findFirst).toHaveBeenCalledWith({
      where: {
        organizationId: "org_123",
        userId: "user_123",
        organization: { environmentId: "env_123" },
      },
      select: {
        id: true,
        organization: {
          select: {
            requireVerifiedEmail: true,
            requireMfa: true,
          },
        },
      },
    });

    expect(mocks.tx.authSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "session_123",
          environmentId: "env_123",
          userId: "user_123",
          revokedAt: null,
        }),
        data: { activeOrganizationId: "org_123" },
      }),
    );
  });

  it("rejects an organization when the user is not a member", async () => {
    mocks.tx.organizationMember.findFirst.mockResolvedValue(null);

    await expect(setActiveOrganization({
      environmentId: "env_123",
      sessionId: "session_123",
      userId: "user_123",
      organizationId: "org_other",
    })).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.authSession.updateMany).not.toHaveBeenCalled();
  });

  it("clears the active organization when null is supplied", async () => {
    await expect(setActiveOrganization({
      environmentId: "env_123",
      sessionId: "session_123",
      userId: "user_123",
      organizationId: null,
    })).resolves.toEqual({ activeOrganizationId: null });

    expect(mocks.tx.organizationMember.findFirst).not.toHaveBeenCalled();
    expect(mocks.tx.authSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { activeOrganizationId: null },
      }),
    );
  });

  it("rejects a session that is expired, revoked, or mismatched", async () => {
    mocks.tx.authSession.updateMany.mockResolvedValue({ count: 0 });

    await expect(setActiveOrganization({
      environmentId: "env_123",
      sessionId: "session_123",
      userId: "user_123",
      organizationId: null,
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});