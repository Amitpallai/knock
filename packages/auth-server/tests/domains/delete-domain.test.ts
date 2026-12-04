import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    domain: {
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

import { deleteDomain } from "../../src/domains/delete-domain";

const domain = {
  id: "domain_123",
  environment: {
    application: {
      workspaceId: "workspace_123",
    },
  },
};

function configureAuthorizedDomain(role = "OWNER") {
  mocks.tx.domain.findFirst.mockResolvedValue(domain);
  mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });
  mocks.tx.domain.delete.mockResolvedValue({ id: "domain_123" });

  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

describe("deleteDomain", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureAuthorizedDomain();
  });

  it("rejects missing or blank user and domain IDs before starting a transaction", async () => {
    const invalidInputs = [
      { userId: "", domainId: "domain_123" },
      { userId: "   ", domainId: "domain_123" },
      { userId: "user_123", domainId: "" },
      { userId: "user_123", domainId: "   " },
    ];

    for (const input of invalidInputs) {
      await expect(deleteDomain(input)).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
    }

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.tx.domain.delete).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when the domain is not accessible to the user", async () => {
    mocks.tx.domain.findFirst.mockResolvedValue(null);

    await expect(
      deleteDomain({ userId: "user_123", domainId: "domain_123" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.workspaceMember.findUnique).not.toHaveBeenCalled();
    expect(mocks.tx.domain.delete).not.toHaveBeenCalled();
  });

  it("scopes the domain lookup through the requesting user's workspace membership", async () => {
    await deleteDomain({
      userId: "user_123",
      domainId: "domain_123",
    });

    expect(mocks.tx.domain.findFirst).toHaveBeenCalledWith({
      where: {
        id: "domain_123",
        environment: {
          application: {
            workspace: {
              members: {
                some: { userId: "user_123" },
              },
            },
          },
        },
      },
      select: {
        id: true,
        environment: {
          select: {
            application: {
              select: {
                workspaceId: true,
              },
            },
          },
        },
      },
    });
  });

  it("returns NOT_FOUND and does not delete if workspace membership is missing", async () => {
    mocks.tx.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      deleteDomain({ userId: "user_123", domainId: "domain_123" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.domain.delete).not.toHaveBeenCalled();
  });

  it.each(["VIEWER", "BILLING"])(
    "rejects the %s role and does not delete the domain",
    async (role) => {
      mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });

      await expect(
        deleteDomain({ userId: "user_123", domainId: "domain_123" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.tx.domain.delete).not.toHaveBeenCalled();
    },
  );

  it.each(["OWNER", "ADMIN", "DEVELOPER"])(
    "allows the %s role to delete the domain",
    async (role) => {
      configureAuthorizedDomain(role);

      await expect(
        deleteDomain({ userId: "user_123", domainId: "domain_123" }),
      ).resolves.toEqual({
        id: "domain_123",
        deleted: true,
      });

      expect(mocks.tx.workspaceMember.findUnique).toHaveBeenCalledWith({
        where: {
          workspaceId_userId: {
            workspaceId: "workspace_123",
            userId: "user_123",
          },
        },
        select: { role: true },
      });

      expect(mocks.tx.domain.delete).toHaveBeenCalledWith({
        where: { id: "domain_123" },
      });
    },
  );

  it("trims user and domain IDs before querying", async () => {
    await deleteDomain({
      userId: "  user_123  ",
      domainId: "  domain_123  ",
    });

    expect(mocks.tx.domain.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "domain_123",
          environment: {
            application: {
              workspace: {
                members: {
                  some: { userId: "user_123" },
                },
              },
            },
          },
        }),
      }),
    );

    expect(mocks.tx.workspaceMember.findUnique).toHaveBeenCalledWith({
      where: {
        workspaceId_userId: {
          workspaceId: "workspace_123",
          userId: "user_123",
        },
      },
      select: { role: true },
    });
  });

  it("performs the lookup, authorization, and deletion inside a Prisma transaction", async () => {
    await deleteDomain({
      userId: "user_123",
      domainId: "domain_123",
    });

    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.tx.domain.findFirst).toHaveBeenCalledTimes(1);
    expect(mocks.tx.workspaceMember.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.tx.domain.delete).toHaveBeenCalledTimes(1);
  });
});