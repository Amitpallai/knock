import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  hashPassword: vi.fn(),
  consumeRateLimit: vi.fn(),
  setupFindUnique: vi.fn(),
  userCount: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    $transaction: mocks.transaction,
    platformSetup: { findUnique: mocks.setupFindUnique },
    platformUser: { count: mocks.userCount },
  },
}));

vi.mock("@knock/auth-core", () => ({
  hashPassword: mocks.hashPassword,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

import {
  PlatformOwnerRegistrationError,
  registerPlatformOwner,
} from "../../src/platform/register-platform-owner";

const input = {
  email: "owner@example.com",
  name: "Platform Owner",
  password: "a-secure-password",
  workspaceName: "Example Workspace",
  applicationName: "Example App",
};

function createTransactionClient(initialized = false) {
  return {
    platformSetup: {
      findUnique: vi.fn().mockResolvedValue(initialized ? { id: "singleton" } : null),
      create: vi.fn().mockResolvedValue({}),
    },
    platformUser: {
      count: vi.fn().mockResolvedValue(initialized ? 1 : 0),
      create: vi.fn().mockResolvedValue({
        id: "user_1",
        email: input.email,
        name: input.name,
      }),
    },
    workspace: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({
        id: "workspace_1",
        name: input.workspaceName,
        slug: "example-workspace",
      }),
    },
    workspaceMember: {
      create: vi.fn().mockResolvedValue({}),
    },
    application: {
      create: vi.fn().mockResolvedValue({
        id: "application_1",
        name: input.applicationName,
        slug: "example-app",
      }),
    },
    environment: {
      createMany: vi.fn().mockResolvedValue({ count: 3 }),
      findFirstOrThrow: vi.fn().mockResolvedValue({ id: "environment_dev" }),
    },
    domain: {
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
  };
}

describe("registerPlatformOwner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hashPassword.mockResolvedValue("hashed-password");
    mocks.consumeRateLimit.mockResolvedValue({ allowed: true });
    mocks.setupFindUnique.mockResolvedValue(null);
    mocks.userCount.mockResolvedValue(0);
  });

  it("creates the first owner, workspace, application, and environments atomically", async () => {
    const tx = createTransactionClient();
    mocks.transaction.mockImplementation(async (callback) => callback(tx));

    const result = await registerPlatformOwner(input);

    expect(result).toMatchObject({
      user: { id: "user_1" },
      workspace: { id: "workspace_1" },
      application: { id: "application_1" },
    });
    expect(tx.platformUser.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          emailVerifiedAt: expect.any(Date),
        }),
      }),
    );
    expect(tx.workspaceMember.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "workspace_1",
        userId: "user_1",
        role: "OWNER",
      },
    });
    expect(tx.environment.createMany).toHaveBeenCalledWith({
      data: [
        { applicationId: "application_1", name: "Development", type: "DEVELOPMENT" },
        { applicationId: "application_1", name: "Staging", type: "STAGING" },
        { applicationId: "application_1", name: "Production", type: "PRODUCTION" },
      ],
    });
    expect(tx.platformSetup.create).toHaveBeenCalledWith({
      data: { id: "singleton", ownerUserId: "user_1" },
    });
  });

  it("rejects public registration after platform initialization", async () => {
    const tx = createTransactionClient(true);
    mocks.transaction.mockImplementation(async (callback) => callback(tx));
    mocks.setupFindUnique.mockResolvedValue({ id: "singleton" });
    mocks.userCount.mockResolvedValue(1);

    const registration = registerPlatformOwner(input);
    await expect(registration).rejects.toBeInstanceOf(
      PlatformOwnerRegistrationError,
    );
    await expect(registration).rejects.toMatchObject({ code: "SIGN_UP_CLOSED" });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(tx.platformUser.create).not.toHaveBeenCalled();
  });

  it("rejects passwords below the minimum length before database work", async () => {
    await expect(
      registerPlatformOwner({ ...input, password: "short" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
