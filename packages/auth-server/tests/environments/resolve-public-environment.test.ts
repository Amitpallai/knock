import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    domain: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

import {
  resolvePublicEnvironment,
  PublicEnvironmentResolutionError,
} from "../../src/environments/resolve-public-environment";

const signInMethods = [
  "password",
  "email_otp",
  "magic_link",
  "google",
  "github",
];

function configureDomain(methods: unknown = signInMethods) {
  mocks.prisma.domain.findMany.mockResolvedValue([
    {
      environmentId: "env_123",
      environment: {
        id: "env_123",
        type: "DEVELOPMENT",
        application: {
          signInMethods: methods,
        },
      },
    },
  ]);
}

describe("resolvePublicEnvironment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureDomain();
  });

  it("returns the environment and its application's sign-in methods", async () => {
    await expect(
      resolvePublicEnvironment("http://localhost:3000"),
    ).resolves.toEqual({
      environmentId: "env_123",
      environmentType: "DEVELOPMENT",
      signInMethods,
    });

    expect(mocks.prisma.domain.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          hostname: "localhost",
          environment: { type: "DEVELOPMENT" },
        }),
        take: 2,
      }),
    );
  });

  it("rejects an empty sign-in methods setting", async () => {
    configureDomain([]);

    await expect(
      resolvePublicEnvironment("http://localhost:3000"),
    ).rejects.toBeInstanceOf(PublicEnvironmentResolutionError);
  });

  it("rejects unsupported sign-in methods", async () => {
    configureDomain(["password", "unknown_method"]);

    await expect(
      resolvePublicEnvironment("http://localhost:3000"),
    ).rejects.toBeInstanceOf(PublicEnvironmentResolutionError);
  });

  it("rejects duplicate sign-in methods", async () => {
    configureDomain(["password", "password"]);

    await expect(
      resolvePublicEnvironment("http://localhost:3000"),
    ).rejects.toBeInstanceOf(PublicEnvironmentResolutionError);
  });

  it("rejects non-array sign-in methods", async () => {
    configureDomain("password");

    await expect(
      resolvePublicEnvironment("http://localhost:3000"),
    ).rejects.toBeInstanceOf(PublicEnvironmentResolutionError);
  });

  it("preserves origin validation", async () => {
    await expect(
      resolvePublicEnvironment("https://example.com/path"),
    ).rejects.toBeInstanceOf(PublicEnvironmentResolutionError);

    expect(mocks.prisma.domain.findMany).not.toHaveBeenCalled();
  });

  it("rejects ambiguous domain matches", async () => {
    mocks.prisma.domain.findMany.mockResolvedValue([
      {
        environmentId: "env_123",
        environment: {
          id: "env_123",
          type: "DEVELOPMENT",
          application: { signInMethods },
        },
      },
      {
        environmentId: "env_456",
        environment: {
          id: "env_456",
          type: "DEVELOPMENT",
          application: { signInMethods },
        },
      },
    ]);

    await expect(
      resolvePublicEnvironment("http://localhost:3000"),
    ).rejects.toBeInstanceOf(PublicEnvironmentResolutionError);
  });
});
