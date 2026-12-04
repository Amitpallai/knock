import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  environmentFindFirst: vi.fn(),
  authUserFindFirst: vi.fn(),
  authUserFindMany: vi.fn(),
  authUserUpdateMany: vi.fn(),
  authUserDeleteMany: vi.fn(),
  organizationMemberFindMany: vi.fn(),
  organizationMemberCount: vi.fn(),
  authSessionCreate: vi.fn(),
  authSessionUpdateMany: vi.fn(),
  authRefreshTokenUpdateMany: vi.fn(),
  verificationTokenUpdateMany: vi.fn(),
  auditLogCreate: vi.fn(),
  auditLogCreateMany: vi.fn(),
  adminImpersonationCreate: vi.fn(),
  adminImpersonationFindFirst: vi.fn(),
  adminImpersonationUpdateMany: vi.fn(),
  adminImpersonationDeleteMany: vi.fn(),
  transaction: vi.fn(),
  issueAccessToken: vi.fn(),
  generateSessionToken: vi.fn(),
  requestPasswordReset: vi.fn(),
  createEmailVerification: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    environment: { findFirst: mocks.environmentFindFirst },
    authUser: {
      findFirst: mocks.authUserFindFirst,
      findMany: mocks.authUserFindMany,
      updateMany: mocks.authUserUpdateMany,
      deleteMany: mocks.authUserDeleteMany,
    },
    authSession: {
      create: mocks.authSessionCreate,
      updateMany: mocks.authSessionUpdateMany,
    },
    authRefreshToken: { updateMany: mocks.authRefreshTokenUpdateMany },
    verificationToken: { updateMany: mocks.verificationTokenUpdateMany },
    auditLog: {
      create: mocks.auditLogCreate,
      createMany: mocks.auditLogCreateMany,
    },
    adminImpersonation: {
      create: mocks.adminImpersonationCreate,
      findFirst: mocks.adminImpersonationFindFirst,
      updateMany: mocks.adminImpersonationUpdateMany,
      deleteMany: mocks.adminImpersonationDeleteMany,
    },
    organizationMember: {
      findMany: mocks.organizationMemberFindMany,
      count: mocks.organizationMemberCount,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@knock/auth-core", () => ({
  generateSessionToken: mocks.generateSessionToken,
}));

vi.mock("../../src/jwt/access-tokens", () => ({
  issueAccessToken: mocks.issueAccessToken,
}));

vi.mock("../../src/users/account-security", () => ({
  requestPasswordReset: mocks.requestPasswordReset,
  createEmailVerification: mocks.createEmailVerification,
}));

import {
  bulkSetCustomerUsersDisabledState,
  scheduleCustomerUserDeletion,
  startCustomerUserImpersonation,
  restoreCustomerUser,
  setCustomerUserEmailVerified,
  updateCustomerUserProfile,
} from "../../src/users/customer-user-management";

const baseInput = {
  actorPlatformUserId: "platform_owner_123",
  environmentId: "env_123",
  targetUserId: "customer_123",
};

const ownerEnvironment = {
  application: {
    workspace: {
      members: [{ role: "OWNER" }],
    },
  },
};

const tx = {
  environment: { findFirst: mocks.environmentFindFirst },
  authUser: {
    findFirst: mocks.authUserFindFirst,
    findMany: mocks.authUserFindMany,
    updateMany: mocks.authUserUpdateMany,
    deleteMany: mocks.authUserDeleteMany,
  },
  organizationMember: {
    findMany: mocks.organizationMemberFindMany,
    count: mocks.organizationMemberCount,
  },
  authSession: {
    create: mocks.authSessionCreate,
    updateMany: mocks.authSessionUpdateMany,
  },
  authRefreshToken: { updateMany: mocks.authRefreshTokenUpdateMany },
  verificationToken: { updateMany: mocks.verificationTokenUpdateMany },
  auditLog: {
    create: mocks.auditLogCreate,
    createMany: mocks.auditLogCreateMany,
  },
  adminImpersonation: {
    create: mocks.adminImpersonationCreate,
    findFirst: mocks.adminImpersonationFindFirst,
    updateMany: mocks.adminImpersonationUpdateMany,
    deleteMany: mocks.adminImpersonationDeleteMany,
  },
};

describe("customer user management", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.environmentFindFirst.mockResolvedValue(ownerEnvironment);
    mocks.authUserFindFirst.mockResolvedValue({
      id: baseInput.targetUserId,
      disabledAt: null,
      disabledBeforeDeletionAt: null,
    });
    mocks.authUserFindMany.mockResolvedValue([]);
    mocks.authUserUpdateMany.mockResolvedValue({ count: 1 });
    mocks.authUserDeleteMany.mockResolvedValue({ count: 1 });
    mocks.organizationMemberFindMany.mockResolvedValue([]);
    mocks.organizationMemberCount.mockResolvedValue(1);
    mocks.authSessionCreate.mockResolvedValue({ id: "session_123" });
    mocks.authSessionUpdateMany.mockResolvedValue({ count: 1 });
    mocks.authRefreshTokenUpdateMany.mockResolvedValue({ count: 1 });
    mocks.verificationTokenUpdateMany.mockResolvedValue({ count: 1 });
    mocks.auditLogCreate.mockResolvedValue({});
    mocks.auditLogCreateMany.mockResolvedValue({ count: 1 });
    mocks.adminImpersonationCreate.mockResolvedValue({
      id: "impersonation_123",
      environmentId: baseInput.environmentId,
      targetUserId: baseInput.targetUserId,
      sessionId: "session_123",
      reason: "Customer support investigation",
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    });
    mocks.adminImpersonationUpdateMany.mockResolvedValue({ count: 1 });
    mocks.adminImpersonationDeleteMany.mockResolvedValue({ count: 0 });
    mocks.transaction.mockImplementation(
      (callback: (database: typeof tx) => unknown) => callback(tx),
    );
    mocks.generateSessionToken.mockReturnValue({
      token: "session-token",
      tokenHash: "session-token-hash",
    });
    mocks.issueAccessToken.mockResolvedValue({
      accessToken: "short-lived-token",
      expiresAt: new Date(Date.now() + 60_000),
    });
  });

  it("preserves a previously disabled state during scheduled deletion", async () => {
    const disabledAt = new Date("2026-01-01T00:00:00.000Z");
    mocks.authUserFindFirst.mockResolvedValue({
      id: baseInput.targetUserId,
      disabledAt,
    });

    await scheduleCustomerUserDeletion(baseInput);

    expect(mocks.authUserUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deletedAt: expect.any(Date),
          disabledAt: expect.any(Date),
          disabledBeforeDeletionAt: disabledAt,
        }),
      }),
    );
    expect(mocks.authSessionUpdateMany).toHaveBeenCalled();
    expect(mocks.adminImpersonationUpdateMany).toHaveBeenCalled();
    expect(mocks.auditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "customer_user.deletion_scheduled",
          actorPlatformUserId: baseInput.actorPlatformUserId,
        }),
      }),
    );
  });

  it("restores a deleted account without reactivating a previously disabled account", async () => {
    const previouslyDisabledAt = new Date("2026-01-01T00:00:00.000Z");
    mocks.authUserFindFirst.mockResolvedValue({
      id: baseInput.targetUserId,
      disabledBeforeDeletionAt: previouslyDisabledAt,
    });

    const restored = await restoreCustomerUser(baseInput);

    expect(mocks.authUserUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          deletedAt: null,
          disabledAt: previouslyDisabledAt,
          disabledBeforeDeletionAt: null,
        },
      }),
    );
    expect(restored.disabledAt).toBe(previouslyDisabledAt);
  });

  it("audits admin profile edits and returns only safe profile fields", async () => {
    mocks.authUserFindFirst.mockResolvedValue({
      id: baseInput.targetUserId,
      email: "customer@example.com",
    });

    await updateCustomerUserProfile({
      ...baseInput,
      profile: { firstName: "Support", username: "support_user" },
    });

    expect(mocks.authUserUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { firstName: "Support", username: "support_user" },
      }),
    );
    expect(mocks.auditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "customer_user.profile_updated",
          actorPlatformUserId: baseInput.actorPlatformUserId,
        }),
      }),
    );
  });

  it("records admin email-verification changes and invalidates outstanding links", async () => {
    mocks.authUserFindFirst.mockResolvedValue({
      id: baseInput.targetUserId,
      email: "customer@example.com",
      emailVerifiedAt: null,
    });

    await setCustomerUserEmailVerified({
      ...baseInput,
      verified: true,
    });

    expect(mocks.verificationTokenUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: baseInput.targetUserId,
          purpose: "EMAIL_VERIFICATION",
        }),
      }),
    );
    expect(mocks.auditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "customer_user.email_verified_by_admin",
        }),
      }),
    );
  });

  it("restricts impersonation to workspace owners", async () => {
    mocks.environmentFindFirst.mockResolvedValue({
      application: {
        workspace: {
          members: [{ role: "ADMIN" }],
        },
      },
    });

    await expect(
      startCustomerUserImpersonation({
        ...baseInput,
        reason: "Customer support investigation",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.authSessionCreate).not.toHaveBeenCalled();
  });

  it("rejects bulk changes exceeding the bounded selection size", async () => {
    await expect(
      bulkSetCustomerUsersDisabledState({
        actorPlatformUserId: baseInput.actorPlatformUserId,
        environmentId: baseInput.environmentId,
        targetUserIds: Array.from({ length: 101 }, (_, index) => `user_${index}`),
        disabled: true,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
