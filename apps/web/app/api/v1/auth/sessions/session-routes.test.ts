import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  resolvePublicEnvironment: vi.fn(),
  validateSession: vi.fn(),
  listUserSessions: vi.fn(),
  revokeUserSession: vi.fn(),
  revokeOtherUserSessions: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  resolvePublicEnvironment: mocks.resolvePublicEnvironment,
  validateSession: mocks.validateSession,
  listUserSessions: mocks.listUserSessions,
  revokeUserSession: mocks.revokeUserSession,
  revokeOtherUserSessions: mocks.revokeOtherUserSessions,
  PublicEnvironmentResolutionError: class PublicEnvironmentResolutionError extends Error {},
}));

import { GET } from "./route";
import { POST } from "./revoke-others/route";
import { DELETE } from "./[sessionId]/route";

const URL = "http://localhost:3000/api/v1/auth/sessions";
const ORIGIN = "http://localhost:3000";

const currentSession = {
  id: "session_current",
  userId: "user_123",
};

const environment = {
  environmentId: "env_123",
  environmentName: "Development",
};

const sessionList = [
  {
    id: "session_current",
    ipAddress: "127.0.0.1",
    userAgent: "Current browser",
    createdAt: new Date("2026-11-19T10:00:00.000Z"),
    lastActiveAt: new Date("2026-11-19T11:00:00.000Z"),
    expiresAt: new Date("2026-12-19T10:00:00.000Z"),
  },
  {
    id: "session_other",
    ipAddress: "192.0.2.10",
    userAgent: "Other browser",
    createdAt: new Date("2026-11-18T10:00:00.000Z"),
    lastActiveAt: new Date("2026-11-18T11:00:00.000Z"),
    expiresAt: new Date("2026-12-18T10:00:00.000Z"),
  },
] as const;

function makeRequest(
  method: string,
  options: {
    origin?: string;
    cookie?: string;
  } = {},
) {
  const headers = new Headers();

  if (options.origin !== undefined) {
    headers.set("origin", options.origin);
  }

  if (options.cookie !== undefined) {
    headers.set("cookie", options.cookie);
  }

  return new NextRequest(URL, { method, headers });
}

function authenticatedRequest(
  method: string,
  options: { origin?: string } = {},
) {
  return makeRequest(method, {
    origin: options.origin ?? ORIGIN,
    cookie: "knock_session=session_token_test",
  });
}

describe("customer session API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.resolvePublicEnvironment.mockResolvedValue(environment);
    mocks.validateSession.mockResolvedValue(currentSession);
    mocks.listUserSessions.mockResolvedValue(sessionList);
    mocks.revokeUserSession.mockResolvedValue(true);
    mocks.revokeOtherUserSessions.mockResolvedValue(2);
  });

  describe("GET /api/v1/auth/sessions", () => {
    it("lists only the authenticated user's sessions and marks the current one", async () => {
      const response = await GET(authenticatedRequest("GET"));

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        sessions: [
          {
            ...sessionList[0],
            createdAt: sessionList[0].createdAt.toISOString(),
            lastActiveAt: sessionList[0].lastActiveAt.toISOString(),
            expiresAt: sessionList[0].expiresAt.toISOString(),
            isCurrent: true,
          },
          {
            ...sessionList[1],
            createdAt: sessionList[1].createdAt.toISOString(),
            lastActiveAt: sessionList[1].lastActiveAt.toISOString(),
            expiresAt: sessionList[1].expiresAt.toISOString(),
            isCurrent: false,
          },
        ],
      });

      expect(mocks.resolvePublicEnvironment).toHaveBeenCalledWith(ORIGIN);
      expect(mocks.validateSession).toHaveBeenCalledWith(
        "session_token_test",
        environment.environmentId,
      );
      expect(mocks.listUserSessions).toHaveBeenCalledWith(
        environment.environmentId,
        currentSession.userId,
      );
    });

    it("rejects a mismatched Origin", async () => {
      const response = await GET(
        authenticatedRequest("GET", {
          origin: "https://attacker.example",
        }),
      );

      expect(response.status).toBe(403);
      expect(mocks.resolvePublicEnvironment).not.toHaveBeenCalled();
      expect(mocks.listUserSessions).not.toHaveBeenCalled();
    });

    it("rejects a request without a session cookie", async () => {
      const response = await GET(
        makeRequest("GET", { origin: ORIGIN }),
      );

      expect(response.status).toBe(401);
      expect(mocks.validateSession).not.toHaveBeenCalled();
      expect(mocks.listUserSessions).not.toHaveBeenCalled();
    });

    it("rejects an invalid session", async () => {
      mocks.validateSession.mockResolvedValue(null);

      const response = await GET(authenticatedRequest("GET"));

      expect(response.status).toBe(401);
      expect(mocks.listUserSessions).not.toHaveBeenCalled();
    });

    it("allows GET when Origin is absent", async () => {
      const response = await GET(
        makeRequest("GET", {
          cookie: "knock_session=session_token_test",
        }),
      );

      expect(response.status).toBe(200);
      expect(mocks.resolvePublicEnvironment).toHaveBeenCalledOnce();
    });
  });

  describe("POST /api/v1/auth/sessions/revoke-others", () => {
    it("revokes other sessions while preserving the current session", async () => {
      const response = await POST(
        authenticatedRequest("POST"),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        revokedCount: 2,
        currentSessionPreserved: true,
        message: "All other active sessions have been revoked.",
      });

      expect(mocks.revokeOtherUserSessions).toHaveBeenCalledWith({
        environmentId: environment.environmentId,
        userId: currentSession.userId,
        currentSessionId: currentSession.id,
      });
    });

    it("requires an Origin header for mutations", async () => {
      const response = await POST(
        makeRequest("POST", {
          cookie: "knock_session=session_token_test",
        }),
      );

      expect(response.status).toBe(403);
      expect(mocks.revokeOtherUserSessions).not.toHaveBeenCalled();
    });

    it("rejects a mismatched Origin", async () => {
      const response = await POST(
        authenticatedRequest("POST", {
          origin: "https://attacker.example",
        }),
      );

      expect(response.status).toBe(403);
      expect(mocks.revokeOtherUserSessions).not.toHaveBeenCalled();
    });

    it("returns an error if revocation fails unexpectedly", async () => {
      mocks.revokeOtherUserSessions.mockRejectedValue(
        new Error("database unavailable"),
      );
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const response = await POST(authenticatedRequest("POST"));

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: "Unable to revoke other sessions.",
      });

      errorSpy.mockRestore();
    });
  });

  describe("DELETE /api/v1/auth/sessions/[sessionId]", () => {
    function deleteRequest(sessionId: string, origin = ORIGIN) {
      return DELETE(
        authenticatedRequest("DELETE", { origin }),
        { params: Promise.resolve({ sessionId }) },
      );
    }

    it("revokes another session without clearing the current cookie", async () => {
      const response = await deleteRequest("session_other");

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        currentSessionRevoked: false,
        message: "Session revoked successfully.",
      });

      expect(mocks.revokeUserSession).toHaveBeenCalledWith({
        environmentId: environment.environmentId,
        userId: currentSession.userId,
        sessionId: "session_other",
      });

      expect(response.headers.get("set-cookie")).toBeNull();
    });

    it("revokes the current session and clears its cookie", async () => {
      const response = await deleteRequest("session_current");

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        currentSessionRevoked: true,
        message: "Session revoked successfully.",
      });

      const cookie = response.headers.get("set-cookie") ?? "";
      expect(cookie).toContain("knock_session=");
      expect(cookie).toContain("Max-Age=0");
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("Path=/");
    });

    it("returns 404 when the session is not active or does not belong to the user", async () => {
      mocks.revokeUserSession.mockResolvedValue(false);

      const response = await deleteRequest("session_unknown");

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: "Active session not found.",
      });
      expect(response.headers.get("set-cookie")).toBeNull();
    });

    it("rejects an empty session ID", async () => {
      const response = await deleteRequest("");

      expect(response.status).toBe(400);
      expect(mocks.revokeUserSession).not.toHaveBeenCalled();
    });

    it("rejects a session ID longer than 128 characters", async () => {
      const response = await deleteRequest("s".repeat(129));

      expect(response.status).toBe(400);
      expect(mocks.revokeUserSession).not.toHaveBeenCalled();
    });

    it("requires a same-origin request", async () => {
      const response = await deleteRequest(
        "session_other",
        "https://attacker.example",
      );

      expect(response.status).toBe(403);
      expect(mocks.revokeUserSession).not.toHaveBeenCalled();
    });
  });
});
