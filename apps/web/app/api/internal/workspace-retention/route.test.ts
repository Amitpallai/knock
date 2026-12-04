import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  deleteExpiredScheduledWorkspaces: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  deleteExpiredScheduledWorkspaces: mocks.deleteExpiredScheduledWorkspaces,
}));

import { POST } from "./route";

function request(token?: string) {
  return new NextRequest(
    "http://localhost:3000/api/internal/workspace-retention",
    {
      method: "POST",
      headers: token ? { authorization: `Bearer ${token}` } : {},
    },
  );
}

describe("workspace retention cleanup route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("Knock_WORKSPACE_CLEANUP_SECRET", "a-secure-cleanup-secret");
    mocks.deleteExpiredScheduledWorkspaces.mockResolvedValue({
      deletedCount: 2,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not run when cleanup is not configured", async () => {
    vi.stubEnv("Knock_WORKSPACE_CLEANUP_SECRET", "");
    const response = await POST(request("a-secure-cleanup-secret"));
    expect(response.status).toBe(503);
    expect(mocks.deleteExpiredScheduledWorkspaces).not.toHaveBeenCalled();
  });

  it("requires the configured cleanup secret", async () => {
    const response = await POST(request("wrong-secret"));
    expect(response.status).toBe(401);
    expect(mocks.deleteExpiredScheduledWorkspaces).not.toHaveBeenCalled();
  });

  it("purges only expired schedules after authenticating the worker", async () => {
    const response = await POST(request("a-secure-cleanup-secret"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deletedCount: 2 });
    expect(mocks.deleteExpiredScheduledWorkspaces).toHaveBeenCalledOnce();
  });
});
