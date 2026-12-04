import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  listOrganizationAuditHistory: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  listOrganizationAuditHistory: mocks.listOrganizationAuditHistory,
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: vi.fn().mockResolvedValue({
    environmentId: "environment_123",
    session: { userId: "user_123" },
  }),
}));

vi.mock("@/lib/account-security-api", () => ({
  securityJson: (body: unknown, status = 200) =>
    Response.json(body, { status }),
}));

import { GET } from "./route";

describe("organization audit export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listOrganizationAuditHistory.mockResolvedValue([
      {
        id: "audit_1",
        actorUserId: "user_1",
        action: "=FORMULA()",
        metadata: { note: 'quoted "value"' },
        createdAt: new Date("2026-01-02T03:04:05.000Z"),
      },
    ]);
  });

  it("exports the authorized audit result as formula-safe CSV", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/organizations/org_123/audit?format=csv&limit=1",
    );
    const response = await GET(request, {
      params: Promise.resolve({ organizationId: "org_123" }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    const csv = await response.text();
    expect(csv).toContain("'=FORMULA()");
    expect(csv).toContain('{""note"":');
    expect(mocks.listOrganizationAuditHistory).toHaveBeenCalledWith({
      environmentId: "environment_123",
      organizationId: "org_123",
      userId: "user_123",
      limit: 1,
    });
  });

  it("rejects unsupported export formats", async () => {
    const response = await GET(
      new NextRequest(
        "http://localhost/api/v1/organizations/org_123/audit?format=xml",
      ),
      { params: Promise.resolve({ organizationId: "org_123" }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.listOrganizationAuditHistory).not.toHaveBeenCalled();
  });
});
