import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environmentFindFirst: vi.fn(),
  authUserFindMany: vi.fn(),
  authUserCount: vi.fn(),
  transaction: vi.fn(),
  tx: {
    authUserFindFirst: vi.fn(),
    authUserUpdateMany: vi.fn(),
    authSessionUpdateMany: vi.fn(),
    authRefreshTokenUpdateMany: vi.fn(),
    adminImpersonationUpdateMany: vi.fn(),
    auditLogCreate: vi.fn(),
  },
}));

vi.mock("database", () => ({
  prisma: {
    environment: {
      findFirst: mocks.environmentFindFirst,
    },
    authUser: {
      findMany: mocks.authUserFindMany,
      count: mocks.authUserCount,
    },
    $transaction: mocks.transaction,
  },
}));

import {
  listCustomerUsers,
  setCustomerUserDisabledState,
  UserDirectoryError,
} from "../../src/users/user-directory";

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
  userId: "user_123",
  environmentId: "env_123",
};

describe("Customer user directory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.environmentFindFirst.mockResolvedValue(environment);
    mocks.authUserFindMany.mockResolvedValue([]);
    mocks.authUserCount.mockResolvedValue(0);
    mocks.tx.authUserFindFirst.mockResolvedValue({
      id: "customer_456",
      disabledAt: null,
      deletedAt: null,
    });
    mocks.tx.authUserUpdateMany.mockResolvedValue({ count: 1 });
    mocks.tx.authSessionUpdateMany.mockResolvedValue({ count: 2 });
    mocks.tx.authRefreshTokenUpdateMany.mockResolvedValue({ count: 3 });
    mocks.transaction.mockImplementation(
      (callback: (tx: unknown) => unknown) => callback({
        authUser: {
          findFirst: mocks.tx.authUserFindFirst,
          updateMany: mocks.tx.authUserUpdateMany,
        },
        authSession: {
          updateMany: mocks.tx.authSessionUpdateMany,
        },
        authRefreshToken: {
          updateMany: mocks.tx.authRefreshTokenUpdateMany,
        },
        adminImpersonation: {
          updateMany: mocks.tx.adminImpersonationUpdateMany,
        },
        auditLog: {
          create: mocks.tx.auditLogCreate,
        },
      }),
    );
  });

  it("rejects invalid IDs and pagination before database access", async () => {
    await expect(
      listCustomerUsers({ ...baseInput, userId: " " }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      listCustomerUsers({ ...baseInput, page: 0 }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      listCustomerUsers({ ...baseInput, pageSize: 101 }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("rejects an invalid status", async () => {
    await expect(
      listCustomerUsers({
        ...baseInput,
        status: "unknown" as never,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("scopes environment access to workspace membership", async () => {
    await listCustomerUsers(baseInput);

    expect(mocks.environmentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "env_123",
          application: {
            workspace: {
              members: {
                some: { userId: "user_123" },
              },
            },
          },
        },
      }),
    );
  });

  it("does not allow users outside the workspace to access the directory", async () => {
    mocks.environmentFindFirst.mockResolvedValue(null);

    await expect(
      listCustomerUsers(baseInput),
    ).rejects.toBeInstanceOf(UserDirectoryError);

    expect(mocks.authUserFindMany).not.toHaveBeenCalled();
    expect(mocks.authUserCount).not.toHaveBeenCalled();
  });

  it.each(["DEVELOPER", "BILLING", "VIEWER"])(
    "prevents %s members from reading customer users",
    async (role) => {
      mocks.environmentFindFirst.mockResolvedValue({
        ...environment,
        application: {
          ...environment.application,
          workspace: { members: [{ role }] },
        },
      });

      await expect(
        listCustomerUsers(baseInput),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.authUserFindMany).not.toHaveBeenCalled();
      expect(mocks.authUserCount).not.toHaveBeenCalled();
    },
  );

  it("allows owners and admins to list customer users", async () => {
    for (const role of ["OWNER", "ADMIN"]) {
      mocks.environmentFindFirst.mockResolvedValue({
        ...environment,
        application: {
          ...environment.application,
          workspace: { members: [{ role }] },
        },
      });

      await expect(listCustomerUsers(baseInput)).resolves.toMatchObject({
        environment: {
          id: "env_123",
          applicationId: "app_123",
        },
        pagination: {
          page: 1,
          pageSize: 25,
          total: 0,
          totalPages: 0,
        },
      });
    }
  });

  it("searches profile fields within the selected environment", async () => {
    await listCustomerUsers({
      ...baseInput,
      search: "  alex@example.com  ",
    });

    expect(mocks.authUserFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          environmentId: "env_123",
          OR: [
            { email: { contains: "alex@example.com", mode: "insensitive" } },
            { username: { contains: "alex@example.com", mode: "insensitive" } },
            { firstName: { contains: "alex@example.com", mode: "insensitive" } },
            { lastName: { contains: "alex@example.com", mode: "insensitive" } },
          ],
        }),
      }),
    );
  });

  it.each([
    ["active", { deletedAt: null, disabledAt: null }],
    ["disabled", { deletedAt: null, disabledAt: { not: null } }],
    ["verified", { deletedAt: null, emailVerifiedAt: { not: null } }],
    ["unverified", { deletedAt: null, emailVerifiedAt: null }],
    ["deleted", { deletedAt: { not: null } }],
  ] as const)("applies the %s status filter", async (status, expected) => {
    await listCustomerUsers({ ...baseInput, status });

    expect(mocks.authUserFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          environmentId: "env_123",
          ...expected,
        }),
      }),
    );
  });

  it("uses bounded pagination and returns safe user fields", async () => {
    const createdAt = new Date("2026-01-01T00:00:00.000Z");

    mocks.authUserFindMany.mockResolvedValue([
      {
        id: "customer_123",
        email: "alex@example.com",
        username: "alex",
        firstName: "Alex",
        lastName: "Smith",
        imageUrl: null,
        emailVerifiedAt: createdAt,
        disabledAt: null,
        createdAt,
        updatedAt: createdAt,
      },
    ]);
    mocks.authUserCount.mockResolvedValue(51);

    const result = await listCustomerUsers({
      ...baseInput,
      page: 2,
      pageSize: 25,
    });

    expect(mocks.authUserFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { environmentId: "env_123", deletedAt: null },
        orderBy: { createdAt: "desc" },
        skip: 25,
        take: 25,
        select: expect.objectContaining({
          id: true,
          email: true,
          emailVerifiedAt: true,
          disabledAt: true,
          deletedAt: true,
        }),
      }),
    );

    expect(result.pagination).toEqual({
      page: 2,
      pageSize: 25,
      total: 51,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });

    expect(result.users[0]).not.toHaveProperty("password");
    expect(result.users[0]).not.toHaveProperty("sessions");
    expect(result.users[0]).not.toHaveProperty("mfaCredential");
  });

  it("uses the same environment filter for the count query", async () => {
    await listCustomerUsers(baseInput);

    expect(mocks.authUserCount).toHaveBeenCalledWith({
      where: { environmentId: "env_123", deletedAt: null },
    });
  });
});

describe("Customer account management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.environmentFindFirst.mockResolvedValue(environment);
    mocks.tx.authUserFindFirst.mockResolvedValue({
      id: "customer_456",
      disabledAt: null,
      deletedAt: null,
    });
    mocks.tx.authUserUpdateMany.mockResolvedValue({ count: 1 });
    mocks.tx.authSessionUpdateMany.mockResolvedValue({ count: 2 });
    mocks.tx.authRefreshTokenUpdateMany.mockResolvedValue({ count: 3 });
    mocks.transaction.mockImplementation(
      (callback: (tx: unknown) => unknown) => callback({
        authUser: {
          findFirst: mocks.tx.authUserFindFirst,
          updateMany: mocks.tx.authUserUpdateMany,
        },
        authSession: {
          updateMany: mocks.tx.authSessionUpdateMany,
        },
        authRefreshToken: {
          updateMany: mocks.tx.authRefreshTokenUpdateMany,
        },
        adminImpersonation: {
          updateMany: mocks.tx.adminImpersonationUpdateMany,
        },
        auditLog: {
          create: mocks.tx.auditLogCreate,
        },
      }),
    );
  });

  it("rejects invalid account management input", async () => {
    await expect(
      setCustomerUserDisabledState({
        ...baseInput,
        targetUserId: "",
        disabled: true,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.environmentFindFirst).not.toHaveBeenCalled();
  });

  it("denies account management to non-admin workspace roles", async () => {
    mocks.environmentFindFirst.mockResolvedValue({
      ...environment,
      application: {
        ...environment.application,
        workspace: { members: [{ role: "DEVELOPER" }] },
      },
    });

    await expect(
      setCustomerUserDisabledState({
        ...baseInput,
        targetUserId: "customer_456",
        disabled: true,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("does not modify a customer outside the selected environment", async () => {
    mocks.tx.authUserFindFirst.mockResolvedValue(null);

    await expect(
      setCustomerUserDisabledState({
        ...baseInput,
        targetUserId: "customer_456",
        disabled: true,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.tx.authUserUpdateMany).not.toHaveBeenCalled();
  });

  it("disables the customer and revokes sessions and refresh tokens transactionally", async () => {
    const result = await setCustomerUserDisabledState({
      ...baseInput,
      targetUserId: "customer_456",
      disabled: true,
    });

    expect(result.id).toBe("customer_456");
    expect(result.disabledAt).toBeInstanceOf(Date);
    expect(mocks.transaction).toHaveBeenCalledOnce();

    expect(mocks.tx.authUserUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "customer_456",
          environmentId: "env_123",
          disabledAt: null,
        },
        data: { disabledAt: expect.any(Date) },
      }),
    );

    expect(mocks.tx.authSessionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environmentId: "env_123",
          userId: "customer_456",
          revokedAt: null,
        },
      }),
    );

    expect(mocks.tx.authRefreshTokenUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environmentId: "env_123",
          session: { is: { userId: "customer_456" } },
          revokedAt: null,
        },
      }),
    );
    expect(mocks.tx.auditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "customer_user.disabled",
          actorPlatformUserId: "user_123",
        }),
      }),
    );
  });

  it("reactivates a disabled customer without restoring old sessions", async () => {
    mocks.tx.authUserFindFirst.mockResolvedValue({
      id: "customer_456",
      disabledAt: new Date("2026-01-01T00:00:00.000Z"),
      deletedAt: null,
    });

    const result = await setCustomerUserDisabledState({
      ...baseInput,
      targetUserId: "customer_456",
      disabled: false,
    });

    expect(result).toEqual({
      id: "customer_456",
      disabledAt: null,
    });

    expect(mocks.tx.authUserUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "customer_456",
          environmentId: "env_123",
          disabledAt: { not: null },
        },
        data: { disabledAt: null },
      }),
    );

    expect(mocks.tx.authSessionUpdateMany).not.toHaveBeenCalled();
    expect(mocks.tx.authRefreshTokenUpdateMany).not.toHaveBeenCalled();
    expect(mocks.tx.auditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "customer_user.reactivated",
          actorPlatformUserId: "user_123",
        }),
      }),
    );
  });
});