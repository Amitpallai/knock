import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  cancelWorkspaceDeletion: vi.fn(),
  getPlatformUser: vi.fn(),
  scheduleWorkspaceDeletion: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class WorkspaceDeletionError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_INPUT"
        | "NOT_FOUND"
        | "FORBIDDEN"
        | "ALREADY_SCHEDULED"
        | "NOT_SCHEDULED",
    ) {
      super(message);
      this.name = "WorkspaceDeletionError";
    }
  }
  return {
    cancelWorkspaceDeletion: mocks.cancelWorkspaceDeletion,
    scheduleWorkspaceDeletion: mocks.scheduleWorkspaceDeletion,
    WorkspaceDeletionError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { DELETE, POST } from "./route";

const context = { params: Promise.resolve({ workspaceId: "workspace_123" }) };

function request(
  method: "POST" | "DELETE",
  body?: string,
  origin = "http://localhost:3000",
) {
  return new NextRequest(
    "http://localhost:3000/api/v1/platform/workspaces/workspace_123/deletion",
    {
      method,
      headers: {
        origin,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body } : {}),
    },
  );
}

describe("workspace deletion schedule route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("Knock_DASHBOARD_ORIGIN", "http://localhost:3000");
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.scheduleWorkspaceDeletion.mockResolvedValue({
      id: "workspace_123",
      slug: "workspace-slug",
      deletionScheduledAt: new Date("2026-12-31T00:00:00.000Z"),
    });
    mocks.cancelWorkspaceDeletion.mockResolvedValue({
      id: "workspace_123",
      slug: "workspace-slug",
      deletionScheduledAt: null,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("schedules deletion only after receiving the exact confirmation slug", async () => {
    const response = await POST(
      request("POST", JSON.stringify({ confirmationSlug: "workspace-slug" })),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.scheduleWorkspaceDeletion).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: "workspace_123",
      confirmationSlug: "workspace-slug",
    });
  });

  it("rejects cross-origin schedule requests before changing data", async () => {
    const response = await POST(
      request(
        "POST",
        JSON.stringify({ confirmationSlug: "workspace-slug" }),
        "https://attacker.example",
      ),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.scheduleWorkspaceDeletion).not.toHaveBeenCalled();
  });

  it("allows the owner to cancel an existing schedule", async () => {
    const response = await DELETE(request("DELETE"), context);

    expect(response.status).toBe(200);
    expect(mocks.cancelWorkspaceDeletion).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: "workspace_123",
    });
  });
});
