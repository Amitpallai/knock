import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  listUserOrganizations: vi.fn(),
  createOrganization: vi.fn(),
  getOrganization: vi.fn(),
  updateOrganization: vi.fn(),
  deleteOrganization: vi.fn(),
  listOrganizationMembers: vi.fn(),
  addOrganizationMember: vi.fn(),
  updateOrganizationMemberRole: vi.fn(),
  removeOrganizationMember: vi.fn(),
  setActiveOrganization: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@knock/auth-server", () => ({
  listUserOrganizations: mocks.listUserOrganizations,
  createOrganization: mocks.createOrganization,
  getOrganization: mocks.getOrganization,
  updateOrganization: mocks.updateOrganization,
  deleteOrganization: mocks.deleteOrganization,
  listOrganizationMembers: mocks.listOrganizationMembers,
  addOrganizationMember: mocks.addOrganizationMember,
  updateOrganizationMemberRole: mocks.updateOrganizationMemberRole,
  removeOrganizationMember: mocks.removeOrganizationMember,
  setActiveOrganization: mocks.setActiveOrganization,
  OrganizationAdminError: class OrganizationAdminError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
  OrganizationError: class OrganizationError extends Error {
    code: string;

    constructor(message: string, code: string) {
      super(message);
      this.name = "OrganizationError";
      this.code = code;
    }
  },
}));

import { OrganizationError } from "@knock/auth-server";
import {
  GET as listOrganizations,
  POST as createOrganizationRoute,
} from "./route";
import { POST as setActiveOrganizationRoute } from "./active/route";
import {
  GET as getOrganizationRoute,
  PATCH as updateOrganizationRoute,
  DELETE as deleteOrganizationRoute,
} from "./[organizationId]/route";
import {
  GET as listMembersRoute,
  POST as addMemberRoute,
} from "./[organizationId]/members/route";
import {
  PATCH as updateMemberRoute,
  DELETE as removeMemberRoute,
} from "./[organizationId]/members/[memberUserId]/route";

const ORIGIN = "http://localhost";
const BASE = "/api/v1/organizations";

const authSuccess = {
  environmentId: "env_test",
  session: {
    id: "session_test",
    userId: "user_test",
    activeOrganizationId: null,
  },
};

const organization = {
  id: "org_test",
  environmentId: "env_test",
  name: "Example Organization",
  slug: "example-organization",
};

function request(
  path: string,
  method: string,
  body?: unknown,
  includeOrigin = true,
) {
  const headers = new Headers();

  if (includeOrigin) headers.set("origin", ORIGIN);
  if (body !== undefined) headers.set("content-type", "application/json");

  return new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const orgContext = {
  params: Promise.resolve({ organizationId: "org_test" }),
};

const memberContext = {
  params: Promise.resolve({
    organizationId: "org_test",
    memberUserId: "user_member",
  }),
};

describe("customer organization API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(authSuccess);
    mocks.listUserOrganizations.mockResolvedValue([organization]);
    mocks.createOrganization.mockResolvedValue(organization);
    mocks.getOrganization.mockResolvedValue({
      organization,
      role: "OWNER",
    });
    mocks.updateOrganization.mockResolvedValue(organization);
    mocks.deleteOrganization.mockResolvedValue({ id: "org_test" });
    mocks.listOrganizationMembers.mockResolvedValue([]);
    mocks.addOrganizationMember.mockResolvedValue({
      userId: "user_member",
      role: "MEMBER",
    });
    mocks.updateOrganizationMemberRole.mockResolvedValue({
      userId: "user_member",
      role: "ADMIN",
    });
    mocks.removeOrganizationMember.mockResolvedValue({
      userId: "user_member",
    });
    mocks.setActiveOrganization.mockResolvedValue({
      activeOrganizationId: "org_test",
    });
  });

  describe("GET /api/v1/organizations", () => {
    it("lists organizations for the authenticated customer", async () => {
      const response = await listOrganizations(request(BASE, "GET"));

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        organizations: [organization],
        activeOrganizationId: null,
      });

      expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
        expect.anything(),
        false,
      );
      expect(mocks.listUserOrganizations).toHaveBeenCalledWith({
        environmentId: "env_test",
        userId: "user_test",
      });
      expect(response.headers.get("cache-control")).toContain("no-store");
    });

    it("returns the authentication response without listing organizations", async () => {
      mocks.authenticateCustomerSession.mockResolvedValue({
        response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
      });

      const response = await listOrganizations(request(BASE, "GET"));

      expect(response.status).toBe(401);
      expect(mocks.listUserOrganizations).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/v1/organizations/active", () => {
    it("sets the active organization for the authenticated session", async () => {
      const response = await setActiveOrganizationRoute(
        request(`${BASE}/active`, "POST", { organizationId: "org_test" }),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        success: true,
        activeOrganizationId: "org_test",
      });
      expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
        expect.anything(),
        true,
      );
      expect(mocks.setActiveOrganization).toHaveBeenCalledWith({
        environmentId: "env_test",
        sessionId: "session_test",
        userId: "user_test",
        organizationId: "org_test",
      });
    });

    it("clears the active organization when null is supplied", async () => {
      mocks.setActiveOrganization.mockResolvedValue({
        activeOrganizationId: null,
      });

      const response = await setActiveOrganizationRoute(
        request(`${BASE}/active`, "POST", { organizationId: null }),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        success: true,
        activeOrganizationId: null,
      });
    });

    it("rejects unexpected request properties", async () => {
      const response = await setActiveOrganizationRoute(
        request(`${BASE}/active`, "POST", {
          organizationId: "org_test",
          userId: "attacker",
        }),
      );

      expect(response.status).toBe(400);
      expect(mocks.setActiveOrganization).not.toHaveBeenCalled();
    });

    it("returns the authentication response without changing the active organization", async () => {
      mocks.authenticateCustomerSession.mockResolvedValue({
        response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
      });

      const response = await setActiveOrganizationRoute(
        request(`${BASE}/active`, "POST", { organizationId: "org_test" }),
      );

      expect(response.status).toBe(401);
      expect(mocks.setActiveOrganization).not.toHaveBeenCalled();
    });
  });
  describe("POST /api/v1/organizations", () => {
    it("creates an organization for the authenticated customer", async () => {
      const response = await createOrganizationRoute(
        request(BASE, "POST", { name: "Example Organization" }),
      );

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toMatchObject({
        success: true,
        organization,
      });

      expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
        expect.anything(),
        true,
      );
      expect(mocks.createOrganization).toHaveBeenCalledWith({
        environmentId: "env_test",
        userId: "user_test",
        name: "Example Organization",
      });
    });

    it("rejects an invalid organization name", async () => {
      const response = await createOrganizationRoute(
        request(BASE, "POST", { name: "x" }),
      );

      expect(response.status).toBe(400);
      expect(mocks.createOrganization).not.toHaveBeenCalled();
    });

    it("rejects unexpected request properties", async () => {
      const response = await createOrganizationRoute(
        request(BASE, "POST", {
          name: "Example Organization",
          userId: "attacker",
        }),
      );

      expect(response.status).toBe(400);
      expect(mocks.createOrganization).not.toHaveBeenCalled();
    });

    it("maps a slug conflict to 409", async () => {
      mocks.createOrganization.mockRejectedValue(
        new OrganizationError("Slug already exists", "SLUG_CONFLICT"),
      );

      const response = await createOrganizationRoute(
        request(BASE, "POST", { name: "Example Organization" }),
      );

      expect(response.status).toBe(409);
    });
  });

  describe("GET/PATCH/DELETE /api/v1/organizations/[organizationId]", () => {
    it("retrieves an organization", async () => {
      const response = await getOrganizationRoute(
        request(`${BASE}/org_test`, "GET"),
        orgContext,
      );

      expect(response.status).toBe(200);
      expect(mocks.getOrganization).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
      });
    });

    it("updates an organization", async () => {
      const response = await updateOrganizationRoute(
        request(`${BASE}/org_test`, "PATCH", {
          name: "Renamed Organization",
          slug: "renamed-organization",
        }),
        orgContext,
      );

      expect(response.status).toBe(200);
      expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
        expect.anything(),
        true,
      );
      expect(mocks.updateOrganization).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
        name: "Renamed Organization",
        slug: "renamed-organization",
      });
    });

    it("rejects an empty organization update", async () => {
      const response = await updateOrganizationRoute(
        request(`${BASE}/org_test`, "PATCH", {}),
        orgContext,
      );

      expect(response.status).toBe(400);
      expect(mocks.updateOrganization).not.toHaveBeenCalled();
    });

    it("rejects an invalid slug", async () => {
      const response = await updateOrganizationRoute(
        request(`${BASE}/org_test`, "PATCH", {
          slug: "invalid slug!",
        }),
        orgContext,
      );

      expect(response.status).toBe(400);
      expect(mocks.updateOrganization).not.toHaveBeenCalled();
    });

    it("deletes an organization through the service", async () => {
      const response = await deleteOrganizationRoute(
        request(`${BASE}/org_test`, "DELETE"),
        orgContext,
      );

      expect(response.status).toBe(200);
      expect(mocks.deleteOrganization).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
      });
    });

    it("maps forbidden organization access to 403", async () => {
      mocks.getOrganization.mockRejectedValue(
        new OrganizationError("Access denied", "FORBIDDEN"),
      );

      const response = await getOrganizationRoute(
        request(`${BASE}/org_test`, "GET"),
        orgContext,
      );

      expect(response.status).toBe(403);
    });
  });

  describe("GET/POST /api/v1/organizations/[organizationId]/members", () => {
    it("lists organization members", async () => {
      const response = await listMembersRoute(
        request(`${BASE}/org_test/members`, "GET"),
        orgContext,
      );

      expect(response.status).toBe(200);
      expect(mocks.listOrganizationMembers).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
      });
    });

    it("adds an existing customer as a member", async () => {
      const response = await addMemberRoute(
        request(`${BASE}/org_test/members`, "POST", {
          memberUserId: "user_member",
          role: "MEMBER",
        }),
        orgContext,
      );

      expect(response.status).toBe(201);
      expect(mocks.addOrganizationMember).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
        memberUserId: "user_member",
        role: "MEMBER",
      });
    });

    it("rejects an invalid member role", async () => {
      const response = await addMemberRoute(
        request(`${BASE}/org_test/members`, "POST", {
          memberUserId: "user_member",
          role: "OWNER",
        }),
        orgContext,
      );

      expect(response.status).toBe(400);
      expect(mocks.addOrganizationMember).not.toHaveBeenCalled();
    });

    it("rejects missing member IDs", async () => {
      const response = await addMemberRoute(
        request(`${BASE}/org_test/members`, "POST", {}),
        orgContext,
      );

      expect(response.status).toBe(400);
      expect(mocks.addOrganizationMember).not.toHaveBeenCalled();
    });
  });

  describe("PATCH/DELETE organization member", () => {
    it("updates a member role", async () => {
      const response = await updateMemberRoute(
        request(`${BASE}/org_test/members/user_member`, "PATCH", {
          role: "ADMIN",
        }),
        memberContext,
      );

      expect(response.status).toBe(200);
      expect(mocks.updateOrganizationMemberRole).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
        memberUserId: "user_member",
        role: "ADMIN",
      });
    });

    it("rejects assigning the OWNER role through the member API", async () => {
      const response = await updateMemberRoute(
        request(`${BASE}/org_test/members/user_member`, "PATCH", {
          role: "OWNER",
        }),
        memberContext,
      );

      expect(response.status).toBe(400);
      expect(mocks.updateOrganizationMemberRole).not.toHaveBeenCalled();
    });

    it("removes a member", async () => {
      const response = await removeMemberRoute(
        request(`${BASE}/org_test/members/user_member`, "DELETE"),
        memberContext,
      );

      expect(response.status).toBe(200);
      expect(mocks.removeOrganizationMember).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
        memberUserId: "user_member",
      });
    });

    it("maps protected-owner errors to 403", async () => {
      mocks.removeOrganizationMember.mockRejectedValue(
        new OrganizationError("Owner cannot be removed", "OWNER_PROTECTED"),
      );

      const response = await removeMemberRoute(
        request(`${BASE}/org_test/members/user_member`, "DELETE"),
        memberContext,
      );

      expect(response.status).toBe(403);
    });
  });

  describe("mutation authentication", () => {
    it("requires same-origin authentication for every mutation route", async () => {
      await createOrganizationRoute(
        request(BASE, "POST", { name: "Example Organization" }),
      );
      await setActiveOrganizationRoute(
        request(`${BASE}/active`, "POST", { organizationId: "org_test" }),
      );
      await updateOrganizationRoute(
        request(`${BASE}/org_test`, "PATCH", { name: "Renamed Organization" }),
        orgContext,
      );
      await deleteOrganizationRoute(
        request(`${BASE}/org_test`, "DELETE"),
        orgContext,
      );
      await addMemberRoute(
        request(`${BASE}/org_test/members`, "POST", {
          memberUserId: "user_member",
        }),
        orgContext,
      );
      await updateMemberRoute(
        request(`${BASE}/org_test/members/user_member`, "PATCH", {
          role: "MEMBER",
        }),
        memberContext,
      );
      await removeMemberRoute(
        request(`${BASE}/org_test/members/user_member`, "DELETE"),
        memberContext,
      );

      expect(mocks.authenticateCustomerSession).toHaveBeenCalledTimes(7);

      for (const call of mocks.authenticateCustomerSession.mock.calls) {
        expect(call[1]).toBe(true);
      }
    });
  });
});
