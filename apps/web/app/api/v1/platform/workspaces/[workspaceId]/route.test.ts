import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  renameWorkspace: vi.fn(),
  getPlatformUser: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class RenameWorkspaceError extends Error {
    constructor(
      message: string,
      public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN",
    ) {
      super(message);
      this.name = "RenameWorkspaceError";
    }
  }

  return {
    renameWorkspace: mocks.renameWorkspace,
    RenameWorkspaceError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { PATCH } from "./route";
import { RenameWorkspaceError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/workspaces/workspace_123";

const validBody = {
  name: "Updated Workspace",
};

const renamedWorkspace = {
  id: "workspace_123",
  name: "Updated Workspace",
  slug: "original-workspace-slug",
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

function makeRequest(
  body: string,
  extraHeaders: Record<string, string> = {},
) {
  return new NextRequest(URL, {
    method: "PATCH",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
      ...extraHeaders,
    },
    body,
  });
}

const context = {
  params: Promise.resolve({
    workspaceId: "workspace_123",
  }),
};

describe("PATCH /api/v1/platform/workspaces/[workspaceId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.Knock_DASHBOARD_ORIGIN =
      "http://localhost:3000";

    mocks.getPlatformUser.mockResolvedValue({
      id: "user_123",
    });

    mocks.renameWorkspace.mockResolvedValue(renamedWorkspace);
  });

  it("rejects requests with an invalid origin", async () => {
    const response = await PATCH(
      makeRequest(JSON.stringify(validBody), {
        origin: "https://attacker.example",
      }),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.renameWorkspace).not.toHaveBeenCalled();
  });

  it("rejects requests when the dashboard origin is not configured", async () => {
    delete process.env.Knock_DASHBOARD_ORIGIN;

    const response = await PATCH(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await PATCH(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.status).toBe(401);
    expect(mocks.renameWorkspace).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await PATCH(
      makeRequest("{invalid-json"),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.renameWorkspace).not.toHaveBeenCalled();
  });

  it("rejects workspace names shorter than two characters", async () => {
    const response = await PATCH(
      makeRequest(JSON.stringify({ name: "A" })),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.renameWorkspace).not.toHaveBeenCalled();
  });

  it("rejects workspace names longer than 80 characters", async () => {
    const response = await PATCH(
      makeRequest(JSON.stringify({ name: "A".repeat(81) })),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.renameWorkspace).not.toHaveBeenCalled();
  });

  it("rejects unexpected request properties", async () => {
    const response = await PATCH(
      makeRequest(JSON.stringify({
        ...validBody,
        userId: "attacker_user",
      })),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.renameWorkspace).not.toHaveBeenCalled();
  });

  it("renames a workspace and returns the updated workspace", async () => {
    const response = await PATCH(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      workspace: {
        ...renamedWorkspace,
        updatedAt: renamedWorkspace.updatedAt.toISOString(),
      },
    });

    expect(mocks.renameWorkspace).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "Updated Workspace",
    });
  });

  it("trims the workspace name before calling the service", async () => {
    const response = await PATCH(
      makeRequest(JSON.stringify({
        name: "  Updated Workspace  ",
      })),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.renameWorkspace).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "Updated Workspace",
    });
  });

  it.each([
    ["INVALID_INPUT", 400],
    ["NOT_FOUND", 404],
    ["FORBIDDEN", 403],
  ] as const)(
    "maps the %s service error to HTTP %i",
    async (code, expectedStatus) => {
      mocks.renameWorkspace.mockRejectedValue(
        new RenameWorkspaceError("Workspace rename rejected.", code),
      );

      const response = await PATCH(
        makeRequest(JSON.stringify(validBody)),
        context,
      );

      expect(response.status).toBe(expectedStatus);
      expect(mocks.renameWorkspace).toHaveBeenCalledTimes(1);
    },
  );

  it("returns a generic error when the service fails unexpectedly", async () => {
    mocks.renameWorkspace.mockRejectedValue(
      new Error("Sensitive internal database details"),
    );

    const response = await PATCH(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.status).toBe(500);
    expect(await response.json()).not.toHaveProperty(
      "error",
      "Sensitive internal database details",
    );
  });
});
