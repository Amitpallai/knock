import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    workspaceMember: {
      findUnique: vi.fn(),
    },
    application: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    environment: {
      createMany: vi.fn(),
      findMany: vi.fn(),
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

import { createApplication } from "../../src/applications/create-application";

const application = {
  id: "app_123",
  name: "Cloud CafÃ©",
  slug: "cloud-cafe",
  workspaceId: "workspace_123",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

const environments = [
  { id: "env_dev", name: "Development", type: "DEVELOPMENT" },
  { id: "env_staging", name: "Staging", type: "STAGING" },
  { id: "env_prod", name: "Production", type: "PRODUCTION" },
];

function configureAuthorizedWorkspace(role = "OWNER") {
  mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });
  mocks.tx.application.findUnique.mockResolvedValue(null);
  mocks.tx.application.create.mockResolvedValue(application);
  mocks.tx.environment.createMany.mockResolvedValue({ count: 3 });
  mocks.tx.environment.findMany.mockResolvedValue(environments);

  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

describe("createApplication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureAuthorizedWorkspace();
  });

  it("rejects missing or blank user and workspace IDs before starting a transaction", async () => {
    const invalidInputs = [
      { userId: "", workspaceId: "workspace_123", name: "New App" },
      { userId: "   ", workspaceId: "workspace_123", name: "New App" },
      { userId: "user_123", workspaceId: "", name: "New App" },
      { userId: "user_123", workspaceId: "   ", name: "New App" },
    ];

    for (const input of invalidInputs) {
      await expect(createApplication(input)).rejects.toMatchObject({
        code: "INVALID_INPUT",
      });
    }

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.tx.application.create).not.toHaveBeenCalled();
  });

  it.each(["", " ", "A", "A".repeat(81)])(
    "rejects an invalid application name: %s",
    async (name) => {
      await expect(
        createApplication({
          userId: "user_123",
          workspaceId: "workspace_123",
          name,
        }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it("rejects names that cannot produce a valid slug", async () => {
    await expect(
      createApplication({
        userId: "user_123",
        workspaceId: "workspace_123",
        name: "\u4f60\u597d",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("returns WORKSPACE_NOT_FOUND when the user is not a workspace member", async () => {
    mocks.tx.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      createApplication({
        userId: "user_123",
        workspaceId: "workspace_123",
        name: "New App",
      }),
    ).rejects.toMatchObject({ code: "WORKSPACE_NOT_FOUND" });

    expect(mocks.tx.application.create).not.toHaveBeenCalled();
    expect(mocks.tx.environment.createMany).not.toHaveBeenCalled();
  });

  it("checks membership using the supplied workspace and user IDs", async () => {
    await createApplication({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "New App",
    });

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
  });

  it.each(["VIEWER", "BILLING"])(
    "rejects the %s role and does not create an application",
    async (role) => {
      mocks.tx.workspaceMember.findUnique.mockResolvedValue({ role });

      await expect(
        createApplication({
          userId: "user_123",
          workspaceId: "workspace_123",
          name: "New App",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      expect(mocks.tx.application.create).not.toHaveBeenCalled();
      expect(mocks.tx.environment.createMany).not.toHaveBeenCalled();
    },
  );

  it.each(["OWNER", "ADMIN", "DEVELOPER"])(
    "allows the %s role to create an application",
    async (role) => {
      configureAuthorizedWorkspace(role);

      await expect(
        createApplication({
          userId: "user_123",
          workspaceId: "workspace_123",
          name: "New App",
        }),
      ).resolves.toEqual({
        ...application,
        environments,
      });

      expect(mocks.tx.application.create).toHaveBeenCalledTimes(1);
      expect(mocks.tx.environment.createMany).toHaveBeenCalledTimes(1);
    },
  );

  it("normalizes the application name into a URL-safe slug", async () => {
    await createApplication({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "  Cloud Caf\u00e9 Platform!  ",
    });

    expect(mocks.tx.application.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "workspace_123",
        name: "Cloud Caf\u00e9 Platform!",
        slug: "cloud-cafe-platform",
        applicationType: "CONSUMER",
        signInMethods: ["password", "email_otp", "magic_link", "google", "github"],
        organizationsEnabled: false,
        framework: "OTHER",
      },
      select: {
        id: true,
        name: true,
        slug: true,
        workspaceId: true,
        createdAt: true,
      },
    });
  });

  it("generates a unique slug when the base slug already exists", async () => {
    mocks.tx.application.findUnique
      .mockResolvedValueOnce({ id: "existing_app" })
      .mockResolvedValueOnce(null);

    await createApplication({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "New App",
    });

    expect(mocks.tx.application.findUnique).toHaveBeenNthCalledWith(1, {
      where: {
        workspaceId_slug: {
          workspaceId: "workspace_123",
          slug: "new-app",
        },
      },
      select: { id: true },
    });

    expect(mocks.tx.application.findUnique).toHaveBeenNthCalledWith(2, {
      where: {
        workspaceId_slug: {
          workspaceId: "workspace_123",
          slug: "new-app-2",
        },
      },
      select: { id: true },
    });

    expect(mocks.tx.application.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          slug: "new-app-2",
        }),
      }),
    );
  });

  it("creates all three default environments for the new application", async () => {
    await createApplication({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "New App",
    });

    expect(mocks.tx.environment.createMany).toHaveBeenCalledWith({
      data: [
        {
          applicationId: "app_123",
          name: "Development",
          type: "DEVELOPMENT",
        },
        {
          applicationId: "app_123",
          name: "Staging",
          type: "STAGING",
        },
        {
          applicationId: "app_123",
          name: "Production",
          type: "PRODUCTION",
        },
      ],
    });

    expect(mocks.tx.environment.findMany).toHaveBeenCalledWith({
      where: {
        applicationId: "app_123",
      },
      select: {
        id: true,
        name: true,
        type: true,
      },
      orderBy: {
        createdAt: "asc",
      },
    });
  });

  it("trims user ID, workspace ID, and application name", async () => {
    await createApplication({
      userId: "  user_123  ",
      workspaceId: "  workspace_123  ",
      name: "  New App  ",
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

    expect(mocks.tx.application.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          workspaceId: "workspace_123",
          name: "New App",
          slug: "new-app",
          applicationType: "CONSUMER",
          signInMethods: ["password", "email_otp", "magic_link", "google", "github"],
          organizationsEnabled: false,
          framework: "OTHER",
        },
      }),
    );
  });

  it("performs membership, slug lookup, creation, and environment setup in one transaction", async () => {
    await createApplication({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "New App",
    });

    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.tx.workspaceMember.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.tx.application.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.tx.application.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.environment.createMany).toHaveBeenCalledTimes(1);
    expect(mocks.tx.environment.findMany).toHaveBeenCalledTimes(1);
  });

  it("persists custom onboarding settings", async () => {
    await createApplication({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "Custom App",
      applicationType: "B2B",
      signInMethods: ["email_otp", "google"],
      organizationsEnabled: true,
      framework: "NEXTJS",
    });

    expect(mocks.tx.application.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          applicationType: "B2B",
          signInMethods: ["email_otp", "google"],
          organizationsEnabled: true,
          framework: "NEXTJS",
        }),
      }),
    );
  });

  it.each([
    { applicationType: "INVALID" },
    { framework: "INVALID" },
    { organizationsEnabled: "yes" },
    { signInMethods: [] },
    { signInMethods: ["password", "password"] },
    { signInMethods: ["phone"] },
  ])("rejects invalid onboarding settings: %o", async (settings) => {
    await expect(
      createApplication({
        userId: "user_123",
        workspaceId: "workspace_123",
        name: "Invalid App",
        ...settings,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

});
