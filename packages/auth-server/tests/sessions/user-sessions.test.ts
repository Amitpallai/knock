import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    authSession: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

import {
  listUserSessions,
  revokeUserSession,
  revokeOtherUserSessions,
} from "../../src/sessions/user-sessions";

const environmentId = "env_test_123";
const userId = "user_test_123";
const currentSessionId = "session_current";
const otherSessionId = "session_other";

describe("user session management", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("lists only active sessions for the requested user and environment", async () => {
    const sessions = [
      {
        id: currentSessionId,
        ipAddress: "127.0.0.1",
        userAgent: "Test Browser",
        createdAt: new Date(),
        lastActiveAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    ];

    mocks.prisma.authSession.findMany.mockResolvedValue(sessions);

    await expect(
      listUserSessions(environmentId, userId),
    ).resolves.toEqual(sessions);

    expect(mocks.prisma.authSession.findMany).toHaveBeenCalledWith({
      where: {
        environmentId,
        userId,
        revokedAt: null,
        expiresAt: {
          gt: expect.any(Date),
        },
      },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        lastActiveAt: true,
        expiresAt: true,
      },
      orderBy: {
        lastActiveAt: "desc",
      },
    });
  });

  it("returns an empty list for missing identifiers", async () => {
    await expect(
      listUserSessions("", userId),
    ).resolves.toEqual([]);

    expect(mocks.prisma.authSession.findMany).not.toHaveBeenCalled();
  });

  it("revokes a selected session scoped to its owner and environment", async () => {
    mocks.prisma.authSession.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      revokeUserSession({
        environmentId,
        userId,
        sessionId: otherSessionId,
      }),
    ).resolves.toBe(true);

    expect(mocks.prisma.authSession.updateMany).toHaveBeenCalledWith({
      where: {
        id: otherSessionId,
        environmentId,
        userId,
        revokedAt: null,
        expiresAt: {
          gt: expect.any(Date),
        },
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });
  });

  it("returns false when the selected session is not active or not owned by the user", async () => {
    mocks.prisma.authSession.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      revokeUserSession({
        environmentId,
        userId,
        sessionId: otherSessionId,
      }),
    ).resolves.toBe(false);
  });

  it("does not attempt revocation with missing identifiers", async () => {
    await expect(
      revokeUserSession({
        environmentId,
        userId,
        sessionId: "",
      }),
    ).resolves.toBe(false);

    expect(mocks.prisma.authSession.updateMany).not.toHaveBeenCalled();
  });

  it("revokes other sessions but preserves the current session", async () => {
    mocks.prisma.authSession.updateMany.mockResolvedValue({ count: 3 });

    await expect(
      revokeOtherUserSessions({
        environmentId,
        userId,
        currentSessionId,
      }),
    ).resolves.toBe(3);

    expect(mocks.prisma.authSession.updateMany).toHaveBeenCalledWith({
      where: {
        environmentId,
        userId,
        id: {
          not: currentSessionId,
        },
        revokedAt: null,
        expiresAt: {
          gt: expect.any(Date),
        },
      },
      data: {
        revokedAt: expect.any(Date),
      },
    });
  });

  it("returns zero when there are no other active sessions", async () => {
    mocks.prisma.authSession.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      revokeOtherUserSessions({
        environmentId,
        userId,
        currentSessionId,
      }),
    ).resolves.toBe(0);
  });

  it("does not revoke sessions if the current session ID is missing", async () => {
    await expect(
      revokeOtherUserSessions({
        environmentId,
        userId,
        currentSessionId: "",
      }),
    ).resolves.toBe(0);

    expect(mocks.prisma.authSession.updateMany).not.toHaveBeenCalled();
  });
});
