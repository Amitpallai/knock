import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  createOrganizationInvitation: vi.fn(),
  listOrganizationInvitations: vi.fn(),
  cancelOrganizationInvitation: vi.fn(),
  acceptOrganizationInvitation: vi.fn(),
  getOrganization: vi.fn(),
  sendOrganizationInvitationEmail: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@/lib/account-security-email", () => ({
  sendOrganizationInvitationEmail: mocks.sendOrganizationInvitationEmail,
}));

vi.mock("@knock/auth-server", () => ({
  createOrganizationInvitation: mocks.createOrganizationInvitation,
  listOrganizationInvitations: mocks.listOrganizationInvitations,
  cancelOrganizationInvitation: mocks.cancelOrganizationInvitation,
  acceptOrganizationInvitation: mocks.acceptOrganizationInvitation,
  getOrganization: mocks.getOrganization,

  OrganizationError: class OrganizationError extends Error {
    constructor(message: string, public code: string) {
      super(message);
      this.name = "OrganizationError";
    }
  },

  OrganizationInvitationError: class OrganizationInvitationError extends Error {
    constructor(message: string, public code: string) {
      super(message);
      this.name = "OrganizationInvitationError";
    }
  },
}));

import {
  GET as listInvitations,
  POST as createInvitation,
} from "./[organizationId]/invitations/route";

import {
  DELETE as cancelInvitation,
} from "./[organizationId]/invitations/[invitationId]/route";

import {
  POST as acceptInvitation,
} from "./invitations/accept/route";

const ORIGIN = "http://localhost";
const BASE = "/api/v1/organizations/org_test";

const authSuccess = {
  environmentId: "env_test",
  session: {
    id: "session_test",
    userId: "user_test",
  },
};

const invitation = {
  id: "invitation_test",
  organizationId: "org_test",
  email: "member@example.com",
  role: "MEMBER",
  status: "PENDING",
  expiresAt: "2026-11-27T00:00:00.000Z",
  createdAt: "2026-11-20T00:00:00.000Z",
};

const created = {
  invitation,
  token: "a".repeat(43),
};

const organization = {
  id: "org_test",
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

const invitationContext = {
  params: Promise.resolve({ organizationId: "org_test" }),
};

const cancelContext = {
  params: Promise.resolve({
    organizationId: "org_test",
    invitationId: "invitation_test",
  }),
};

describe("customer organization invitation API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(authSuccess);
    mocks.getOrganization.mockResolvedValue(organization);
    mocks.createOrganizationInvitation.mockResolvedValue(created);
    mocks.listOrganizationInvitations.mockResolvedValue([invitation]);
    mocks.cancelOrganizationInvitation.mockResolvedValue({
      id: "invitation_test",
      canceled: true,
    });
    mocks.acceptOrganizationInvitation.mockResolvedValue({
      membership: {
        id: "membership_test",
        organizationId: "org_test",
        userId: "user_test",
        role: "MEMBER",
      },
      organization,
    });
    mocks.sendOrganizationInvitationEmail.mockResolvedValue(undefined);
  });

  describe("GET invitations", () => {
    it("lists invitations for the authenticated organization manager", async () => {
      const response = await listInvitations(
        request(`${BASE}/invitations`, "GET"),
        invitationContext,
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        invitations: [invitation],
      });

      expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
        expect.anything(),
        false,
      );
    });

    it("returns the authentication response without listing invitations", async () => {
      mocks.authenticateCustomerSession.mockResolvedValue({
        response: NextResponse.json(
          { error: "Unauthorized" },
          { status: 401 },
        ),
      });

      const response = await listInvitations(
        request(`${BASE}/invitations`, "GET"),
        invitationContext,
      );

      expect(response.status).toBe(401);
      expect(mocks.listOrganizationInvitations).not.toHaveBeenCalled();
    });
  });

  describe("POST invitations", () => {
    it("creates an invitation, emails its token, and never returns the token", async () => {
      const response = await createInvitation(
        request(`${BASE}/invitations`, "POST", {
          email: "member@example.com",
          role: "MEMBER",
        }),
        invitationContext,
      );

      expect(response.status).toBe(201);

      const payload = await response.json();
      expect(payload).toEqual({
        success: true,
        invitation,
      });
      expect(JSON.stringify(payload)).not.toContain(created.token);

      expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
        expect.anything(),
        true,
      );

      expect(mocks.createOrganizationInvitation).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
        email: "member@example.com",
        role: "MEMBER",
      });

      expect(mocks.sendOrganizationInvitationEmail).toHaveBeenCalledWith({
        to: invitation.email,
        token: created.token,
        organizationName: organization.name,
        role: "MEMBER",
      });
    });

    it("defaults an omitted role to MEMBER in the email", async () => {
      const response = await createInvitation(
        request(`${BASE}/invitations`, "POST", {
          email: "member@example.com",
        }),
        invitationContext,
      );

      expect(response.status).toBe(201);
      expect(mocks.sendOrganizationInvitationEmail).toHaveBeenCalledWith(
        expect.objectContaining({ role: "MEMBER" }),
      );
    });

    it("rejects invalid email addresses", async () => {
      const response = await createInvitation(
        request(`${BASE}/invitations`, "POST", {
          email: "not-an-email",
        }),
        invitationContext,
      );

      expect(response.status).toBe(400);
      expect(mocks.createOrganizationInvitation).not.toHaveBeenCalled();
    });

    it("rejects unexpected request properties", async () => {
      const response = await createInvitation(
        request(`${BASE}/invitations`, "POST", {
          email: "member@example.com",
          userId: "attacker",
        }),
        invitationContext,
      );

      expect(response.status).toBe(400);
      expect(mocks.createOrganizationInvitation).not.toHaveBeenCalled();
    });

    it("requires same-origin authentication for creation", async () => {
      const response = await createInvitation(
        request(
          `${BASE}/invitations`,
          "POST",
          { email: "member@example.com" },
          false,
        ),
        invitationContext,
      );

      expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
        expect.anything(),
        true,
      );
    });

    it("cancels the invitation and returns 503 when email delivery fails", async () => {
      mocks.sendOrganizationInvitationEmail.mockRejectedValue(
        new Error("Provider failure"),
      );

      const response = await createInvitation(
        request(`${BASE}/invitations`, "POST", {
          email: "member@example.com",
        }),
        invitationContext,
      );

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({
        error: "The invitation email could not be delivered. Please try again.",
      });

      expect(mocks.cancelOrganizationInvitation).toHaveBeenCalledWith({
        environmentId: "env_test",
        organizationId: "org_test",
        userId: "user_test",
        invitationId: invitation.id,
      });
    });

    it("returns a generic delivery error if cancellation also fails", async () => {
      mocks.sendOrganizationInvitationEmail.mockRejectedValue(
        new Error("Provider failure"),
      );
      mocks.cancelOrganizationInvitation.mockRejectedValue(
        new Error("Cancellation failure"),
      );

      const response = await createInvitation(
        request(`${BASE}/invitations`, "POST", {
          email: "member@example.com",
        }),
        invitationContext,
      );

      expect(response.status).toBe(503);
      const payload = await response.json();
      expect(payload.error).toContain("could not be delivered");
      expect(JSON.stringify(payload)).not.toContain("Cancellation failure");
    });
  });

  describe("DELETE invitation", () => {
    it("cancels a pending invitation", async () => {
      const response = await cancelInvitation(
        request(
          `${BASE}/invitations/invitation_test`,
          "DELETE",
        ),
        cancelContext,
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        success: true,
        invitation: { id: "invitation_test", canceled: true },
      });

      expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
        expect.anything(),
        true,
      );
    });

    it("does not cancel an invitation when authentication fails", async () => {
      mocks.authenticateCustomerSession.mockResolvedValue({
        response: NextResponse.json(
          { error: "Unauthorized" },
          { status: 401 },
        ),
      });

      const response = await cancelInvitation(
        request(
          `${BASE}/invitations/invitation_test`,
          "DELETE",
        ),
        cancelContext,
      );

      expect(response.status).toBe(401);
      expect(mocks.cancelOrganizationInvitation).not.toHaveBeenCalled();
    });
  });

  describe("POST accept invitation", () => {
    it("accepts an invitation for the authenticated user", async () => {
      const response = await acceptInvitation(
        request(
          "/api/v1/organizations/invitations/accept",
          "POST",
          { token: created.token },
        ),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        success: true,
        membership: {
          id: "membership_test",
          organizationId: "org_test",
          userId: "user_test",
          role: "MEMBER",
        },
        organization,
      });

      expect(mocks.acceptOrganizationInvitation).toHaveBeenCalledWith({
        environmentId: "env_test",
        userId: "user_test",
        token: created.token,
      });
    });

    it("rejects malformed invitation tokens", async () => {
      const response = await acceptInvitation(
        request(
          "/api/v1/organizations/invitations/accept",
          "POST",
          { token: "invalid" },
        ),
      );

      expect(response.status).toBe(400);
      expect(mocks.acceptOrganizationInvitation).not.toHaveBeenCalled();
    });

    it("rejects unexpected acceptance request properties", async () => {
      const response = await acceptInvitation(
        request(
          "/api/v1/organizations/invitations/accept",
          "POST",
          { token: created.token, userId: "attacker" },
        ),
      );

      expect(response.status).toBe(400);
      expect(mocks.acceptOrganizationInvitation).not.toHaveBeenCalled();
    });

    it("does not accept an invitation without authentication", async () => {
      mocks.authenticateCustomerSession.mockResolvedValue({
        response: NextResponse.json(
          { error: "Unauthorized" },
          { status: 401 },
        ),
      });

      const response = await acceptInvitation(
        request(
          "/api/v1/organizations/invitations/accept",
          "POST",
          { token: created.token },
        ),
      );

      expect(response.status).toBe(401);
      expect(mocks.acceptOrganizationInvitation).not.toHaveBeenCalled();
    });
  });
});