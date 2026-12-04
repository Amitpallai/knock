import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  exportCustomerUsers: vi.fn(),
  getPlatformUser: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  exportCustomerUsers: mocks.exportCustomerUsers,
  CustomerUserManagementError: class CustomerUserManagementError extends Error {
    code = "INVALID_INPUT";
  },
}));

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { GET } from "./route";

const url =
  "http://localhost:3000/api/v1/platform/environments/env_123/users/export";
const context = {
  params: Promise.resolve({ environmentId: "env_123" }),
};

describe("customer user CSV export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPlatformUser.mockResolvedValue({ id: "platform_user_123" });
    mocks.exportCustomerUsers.mockResolvedValue([
      {
        id: "customer_123",
        email: "=SUM(1,1)",
        username: "@formula",
        firstName: "Ada",
        lastName: "Lovelace",
        imageUrl: null,
        emailVerifiedAt: null,
        disabledAt: null,
        deletedAt: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ]);
  });

  it("exports the selected filters as no-store CSV and neutralizes formulas", async () => {
    const request = new NextRequest(`${url}?search=ada&status=verified`);
    const response = await GET(request, context);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.exportCustomerUsers).toHaveBeenCalledWith({
      actorPlatformUserId: "platform_user_123",
      environmentId: "env_123",
      search: "ada",
      status: "verified",
    });

    const csv = await response.text();
    expect(csv).toContain("\"'=SUM(1,1)\"");
    expect(csv).toContain("\"'@formula\"");
  });

  it("does not export data for unauthenticated callers", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await GET(new NextRequest(url), context);

    expect(response.status).toBe(401);
    expect(mocks.exportCustomerUsers).not.toHaveBeenCalled();
  });
});
