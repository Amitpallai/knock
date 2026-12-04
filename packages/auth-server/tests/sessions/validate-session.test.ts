import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    authSession: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  },
  hashSessionToken: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("@knock/auth-core", () => ({
  hashSessionToken: mocks.hashSessionToken,
}));

import { validateSession } from "../../src/sessions/validate-session";

const token = "test-session-token";
const environmentId = "env_test_123";

const session = {
  id: "session_test_123",
  environmentId,
  userId: "user_test_123",
  activeOrganizationId: null,
  activeOrganization: null,
  lastActiveAt: null,
  expiresAt: new Date(Date.now() + 60_000),
  createdAt: new Date(),
  user: {
    id: "user_test_123",
    email: "user@example.com",
    username: "testuser",
    firstName: "Test",
    lastName: "User",
    imageUrl: null,
    emailVerifiedAt: new Date(),
    mfaCredential: null,
  },
};

describe("validateSession", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.hashSessionToken.mockReturnValue("hashed-session-token");
  });

  it("returns an active session after conditionally updating activity", async () => {
    mocks.prisma.authSession.findFirst.mockResolvedValue(session);
    mocks.prisma.authSession.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      validateSession(token, environmentId),
    ).resolves.toEqual(session);

    expect(mocks.prisma.authSession.findFirst).toHaveBeenCalledWith({
      where: {
        tokenHash: "hashed-session-token",
        environmentId,
        revokedAt: null,
        expiresAt: {
          gt: expect.any(Date),
        },
        user: {
          is: {
            environmentId,
            disabledAt: null,
          },
        },
      },
      select: {
        id: true,
        environmentId: true,
        userId: true,
        activeOrganizationId: true,
        expiresAt: true,
        createdAt: true,
        lastActiveAt: true,
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            firstName: true,
            lastName: true,
            imageUrl: true,
            emailVerifiedAt: true,
            mfaCredential: {
              select: {
                enabledAt: true,
              },
            },
          },
        },
        activeOrganization: {
          select: {
            requireVerifiedEmail: true,
            requireMfa: true,
            sessionMaxLifetimeSeconds: true,
            sessionIdleTimeoutSeconds: true,
          },
        },
      },
    });

    expect(mocks.prisma.authSession.updateMany).toHaveBeenCalledWith({
      where: {
        id: session.id,
        environmentId,
        revokedAt: null,
        expiresAt: {
          gt: expect.any(Date),
        },
        user: {
          is: {
            environmentId,
            disabledAt: null,
          },
        },
      },
      data: {
        lastActiveAt: expect.any(Date),
      },
    });
  });

  it("rejects a session revoked between lookup and activity update", async () => {
    mocks.prisma.authSession.findFirst.mockResolvedValue(session);
    mocks.prisma.authSession.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      validateSession(token, environmentId),
    ).resolves.toBeNull();
  });

  it("rejects a session whose account became disabled before activity update", async () => {
    mocks.prisma.authSession.findFirst.mockResolvedValue(session);
    mocks.prisma.authSession.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      validateSession(token, environmentId),
    ).resolves.toBeNull();

    expect(mocks.prisma.authSession.updateMany).toHaveBeenCalled();
  });

  it("returns null when no active session is found", async () => {
    mocks.prisma.authSession.findFirst.mockResolvedValue(null);

    await expect(
      validateSession(token, environmentId),
    ).resolves.toBeNull();

    expect(mocks.prisma.authSession.updateMany).not.toHaveBeenCalled();
  });

  it("rejects missing credentials without querying the database", async () => {
    await expect(validateSession("", environmentId)).resolves.toBeNull();
    await expect(validateSession(token, "")).resolves.toBeNull();

    expect(mocks.prisma.authSession.findFirst).not.toHaveBeenCalled();
    expect(mocks.prisma.authSession.updateMany).not.toHaveBeenCalled();
  });
});
