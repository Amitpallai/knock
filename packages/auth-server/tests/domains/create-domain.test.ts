import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    environment: {
      findFirst: vi.fn(),
    },
    workspaceMember: {
      findUnique: vi.fn(),
    },
    domain: {
      findUnique: vi.fn(),
      create: vi.fn(),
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
  createDomain,
} from "../../src/domains/create-domain";

const environment = {
  id: "environment_123",
  application: {
    workspaceId: "workspace_123",
  },
};

const ownerMembership = {
  role: "OWNER",
};

function configureAuthorizedEnvironment() {
  mocks.tx.environment.findFirst.mockResolvedValue(environment);
  mocks.tx.workspaceMember.findUnique.mockResolvedValue(ownerMembership);
  mocks.tx.domain.findUnique.mockResolvedValue(null);

  mocks.tx.domain.create.mockResolvedValue({
    id: "domain_123",
    environmentId: "environment_123",
    hostname: "auth.example.com",
    isVerified: false,
    verifiedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  });

  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

describe("createDomain", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureAuthorizedEnvironment();
  });

  it("rejects missing user, environment, or hostname", async () => {
    await expect(
      createDomain({
        userId: "",
        environmentId: "environment_123",
        hostname: "auth.example.com",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      createDomain({
        userId: "user_123",
        environmentId: "",
        hostname: "auth.example.com",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      createDomain({
        userId: "user_123",
        environmentId: "environment_123",
        hostname: "",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    "https://auth.example.com",
    "http://auth.example.com",
    "auth.example.com/path",
    "auth.example.com:3000",
    "*.example.com",
    "auth@example.com",
    "auth.example.com?test=1",
    "auth example.com",
  ])("rejects invalid hostname input: %s", async (hostname) => {
    await expect(
      createDomain({
        userId: "user_123",
        environmentId: "environment_123",
        hostname,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    "localhost",
    "service.internal",
    "example",
    "127.0.0.1",
    "192.168.1.10",
    "auth..example.com",
    "-auth.example.com",
    "auth-.example.com",
  ])("rejects invalid or non-public hostname: %s", async (hostname) => {
    await expect(
      createDomain({
        userId: "user_123",
        environmentId: "environment_123",
        hostname,
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when the environment is inaccessible", async () => {
    mocks.tx.environment.findFirst.mockResolvedValue(null);

    await expect(
      createDomain({
        userId: "user_123",
        environmentId: "environment_123",
        hostname: "auth.example.com",
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect(mocks.tx.workspaceMember.findUnique).not.toHaveBeenCalled();
    expect(mocks.tx.domain.create).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when workspace membership is missing", async () => {
    mocks.tx.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      createDomain({
        userId: "user_123",
        environmentId: "environment_123",
        hostname: "auth.example.com",
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect(mocks.tx.domain.create).not.toHaveBeenCalled();
  });

  it("rejects roles that cannot manage domains", async () => {
    mocks.tx.workspaceMember.findUnique.mockResolvedValue({
      role: "VIEWER",
    });

    await expect(
      createDomain({
        userId: "user_123",
        environmentId: "environment_123",
        hostname: "auth.example.com",
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    expect(mocks.tx.domain.findUnique).not.toHaveBeenCalled();
    expect(mocks.tx.domain.create).not.toHaveBeenCalled();
  });

  it("rejects an existing domain in the selected environment", async () => {
    mocks.tx.domain.findUnique.mockResolvedValue({
      id: "existing_domain",
    });

    await expect(
      createDomain({
        userId: "user_123",
        environmentId: "environment_123",
        hostname: "auth.example.com",
      }),
    ).rejects.toMatchObject({
      code: "ALREADY_EXISTS",
    });

    expect(mocks.tx.domain.create).not.toHaveBeenCalled();
  });

  it("normalizes hostname and creates an unverified domain", async () => {
    mocks.tx.domain.create.mockResolvedValue({
      id: "domain_123",
      environmentId: "environment_123",
      hostname: "auth.example.com",
      isVerified: false,
      verifiedAt: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const result = await createDomain({
      userId: " user_123 ",
      environmentId: " environment_123 ",
      hostname: "  AUTH.EXAMPLE.COM.  ",
    });

    expect(result).toMatchObject({
      id: "domain_123",
      environmentId: "environment_123",
      hostname: "auth.example.com",
      isVerified: false,
      verifiedAt: null,
    });

    expect(mocks.tx.domain.findUnique).toHaveBeenCalledWith({
      where: {
        environmentId_hostname: {
          environmentId: "environment_123",
          hostname: "auth.example.com",
        },
      },
      select: {
        id: true,
      },
    });

    expect(mocks.tx.domain.create).toHaveBeenCalledWith({
      data: {
        environmentId: "environment_123",
        hostname: "auth.example.com",
        isVerified: false,
        verifiedAt: null,
      },
      select: {
        id: true,
        environmentId: true,
        hostname: true,
        isVerified: true,
        verifiedAt: true,
        createdAt: true,
      },
    });
  });

  it("converts internationalized hostnames to ASCII", async () => {
    await createDomain({
      userId: "user_123",
      environmentId: "environment_123",
      hostname: "b\u00fccher.com",
    });

    expect(mocks.tx.domain.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hostname: "xn--bcher-kva.com",
        }),
      }),
    );
  });
});