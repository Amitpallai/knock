import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const mocks = vi.hoisted(() => {
  const tx = {
    authUser: { findFirst: vi.fn() },
    organization: { findFirst: vi.fn() },
    organizationMember: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    auditLog: { create: vi.fn() },
    organizationInvitation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
  };

  return {
    tx,
    prisma: { $transaction: vi.fn() },
    consumeRateLimit: vi.fn(),
  };
});

vi.mock("database", () => ({ prisma: mocks.prisma }));
vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

import {
  acceptOrganizationInvitation,
  cancelOrganizationInvitation,
  createOrganizationInvitation,
  listOrganizationInvitations,
} from "../../src/organizations/organization-invitations";

function configureTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );
}

function setOwner() {
  mocks.tx.organizationMember.findUnique.mockResolvedValue(null);
  mocks.tx.organizationMember.findFirst.mockResolvedValue({
    role: "OWNER",
    customRole: null,
  });
}

const pendingInvitation = {
  id: "inv_123",
  organizationId: "org_123",
  normalizedEmail: "member@example.com",
  role: "MEMBER",
  status: "PENDING",
  expiresAt: new Date(Date.now() + 60_000),
  organization: {
    id: "org_123",
    name: "Acme",
    slug: "acme",
  },
};

describe("organization invitation services", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    configureTransaction();

    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 10,
      remaining: 9,
      retryAfterSeconds: 60,
    });

    mocks.tx.organization.findFirst.mockResolvedValue({ id: "org_123" });
    mocks.tx.organizationMember.findUnique.mockResolvedValue(null);
    mocks.tx.organizationMember.create.mockResolvedValue({
      id: "membership_123",
      organizationId: "org_123",
      userId: "user_456",
      role: "MEMBER",
      createdAt: new Date(),
    });

    mocks.tx.authUser.findFirst.mockResolvedValue({
      id: "user_123",
      normalizedEmail: "owner@example.com",
      emailVerifiedAt: new Date(),
    });

    mocks.tx.organizationInvitation.findFirst.mockResolvedValue(null);
    mocks.tx.organizationInvitation.findMany.mockResolvedValue([]);
    mocks.tx.organizationInvitation.create.mockImplementation(
      async ({ data }: { data: Record<string, any> }) => ({
        id: "inv_123",
        organizationId: data.organizationId,
        email: data.email,
        role: data.role,
        status: data.status,
        expiresAt: data.expiresAt,
        createdAt: new Date(),
      }),
    );
    mocks.tx.organizationInvitation.updateMany.mockResolvedValue({ count: 1 });
  });

  it("maps a concurrent pending-invitation unique conflict to INVITATION_EXISTS", async () => {
    setOwner();

    mocks.tx.organizationInvitation.create.mockRejectedValue({
      code: "P2002",
      meta: {
        target: "OrganizationInvitation_one_pending_per_org_email",
      },
    });

    await expect(
      createOrganizationInvitation({
        environmentId: "env_123",
        organizationId: "org_123",
        userId: "user_123",
        email: "member@example.com",
      }),
    ).rejects.toMatchObject({
      code: "INVITATION_EXISTS",
    });
  });
  it("creates an invitation with a hashed token and seven-day expiry", async () => {
    setOwner();

    mocks.tx.authUser.findFirst
      .mockResolvedValueOnce({
        id: "user_123",
        emailVerifiedAt: new Date(),
      })
      .mockResolvedValueOnce(null);

    const result = await createOrganizationInvitation({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      email: "Member@Example.com",
    });

    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.invitation).toMatchObject({
      id: "inv_123",
      email: "Member@Example.com",
      role: "MEMBER",
      status: "PENDING",
    });

    const createCall = mocks.tx.organizationInvitation.create.mock.calls[0][0];
    expect(createCall.data.tokenHash).toBe(
      createHash("sha256").update(result.token).digest("hex"),
    );
    expect(createCall.data.tokenHash).not.toBe(result.token);
    expect(createCall.data.normalizedEmail).toBe("member@example.com");

    const remaining = createCall.data.expiresAt.getTime() - Date.now();
    expect(remaining).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(remaining).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000);

    expect(mocks.consumeRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: "organization:invite:create",
        limit: 10,
      }),
    );
  });

  it("rejects malformed email input", async () => {
    await expect(createOrganizationInvitation({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      email: null as unknown as string,
    })).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an ADMIN invitation from an organization admin", async () => {
    mocks.tx.organizationMember.findUnique.mockResolvedValue({
      role: "ADMIN",
    });
    mocks.tx.organizationMember.findFirst.mockResolvedValue({
      role: "ADMIN",
      customRole: null,
    });

    await expect(createOrganizationInvitation({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "admin_123",
      email: "new@example.com",
      role: "ADMIN",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.tx.organizationInvitation.create).not.toHaveBeenCalled();
  });

  it("rejects invitations from an unverified inviter", async () => {
    setOwner();
    mocks.tx.authUser.findFirst.mockResolvedValueOnce(null);

    await expect(createOrganizationInvitation({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      email: "new@example.com",
    })).rejects.toMatchObject({ code: "EMAIL_NOT_VERIFIED" });

    expect(mocks.tx.organizationInvitation.create).not.toHaveBeenCalled();
  });

  it("does not start a database transaction when rate limited", async () => {
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 120,
    });

    await expect(createOrganizationInvitation({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
      email: "new@example.com",
    })).rejects.toMatchObject({ code: "RATE_LIMITED" });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("lists pending invitations without selecting token hashes", async () => {
    setOwner();
    mocks.tx.organizationInvitation.findMany.mockResolvedValue([
      { id: "inv_123", email: "member@example.com", role: "MEMBER" },
    ]);

    const result = await listOrganizationInvitations({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "user_123",
    });

    expect(result).toHaveLength(1);

    const query = mocks.tx.organizationInvitation.findMany.mock.calls[0][0];
    expect(query.where).toMatchObject({
      organizationId: "org_123",
      environmentId: "env_123",
      status: "PENDING",
    });
    expect(query.select).not.toHaveProperty("tokenHash");
  });

  it("prevents admins from canceling administrator invitations", async () => {
    mocks.tx.organizationMember.findUnique.mockResolvedValue({
      role: "ADMIN",
    });
    mocks.tx.organizationMember.findFirst.mockResolvedValue({
      role: "ADMIN",
      customRole: null,
    });
    mocks.tx.organizationInvitation.findFirst.mockResolvedValue({
      id: "inv_admin",
      role: "ADMIN",
    });

    await expect(cancelOrganizationInvitation({
      environmentId: "env_123",
      organizationId: "org_123",
      userId: "admin_123",
      invitationId: "inv_admin",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.tx.organizationInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("rejects invalid invitation tokens before database access", async () => {
    await expect(acceptOrganizationInvitation({
      environmentId: "env_123",
      userId: "user_456",
      token: "invalid",
    })).rejects.toMatchObject({ code: "INVITATION_INVALID" });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects acceptance by an unverified user", async () => {
    mocks.tx.authUser.findFirst.mockResolvedValue({
      id: "user_456",
      normalizedEmail: "member@example.com",
      emailVerifiedAt: null,
    });

    await expect(acceptOrganizationInvitation({
      environmentId: "env_123",
      userId: "user_456",
      token: "A".repeat(43),
    })).rejects.toMatchObject({ code: "EMAIL_NOT_VERIFIED" });

    expect(mocks.tx.organizationInvitation.findFirst).not.toHaveBeenCalled();
  });

  it("rejects acceptance when the verified email does not match", async () => {
    mocks.tx.authUser.findFirst.mockResolvedValue({
      id: "user_456",
      normalizedEmail: "other@example.com",
      emailVerifiedAt: new Date(),
    });
    mocks.tx.organizationInvitation.findFirst.mockResolvedValue(
      pendingInvitation,
    );

    await expect(acceptOrganizationInvitation({
      environmentId: "env_123",
      userId: "user_456",
      token: "A".repeat(43),
    })).rejects.toMatchObject({ code: "EMAIL_MISMATCH" });

    expect(mocks.tx.organizationInvitation.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.organizationMember.create).not.toHaveBeenCalled();
  });

  it("rejects expired invitations without creating membership", async () => {
    mocks.tx.authUser.findFirst.mockResolvedValue({
      id: "user_456",
      normalizedEmail: "member@example.com",
      emailVerifiedAt: new Date(),
    });
    mocks.tx.organizationInvitation.findFirst.mockResolvedValue({
      ...pendingInvitation,
      expiresAt: new Date(Date.now() - 60_000),
    });

    await expect(acceptOrganizationInvitation({
      environmentId: "env_123",
      userId: "user_456",
      token: "A".repeat(43),
    })).rejects.toMatchObject({ code: "INVITATION_EXPIRED" });

    expect(mocks.tx.organizationMember.create).not.toHaveBeenCalled();
  });

  it("atomically claims a matching invitation and creates membership", async () => {
    mocks.tx.authUser.findFirst.mockResolvedValue({
      id: "user_456",
      normalizedEmail: "member@example.com",
      emailVerifiedAt: new Date(),
    });
    mocks.tx.organizationInvitation.findFirst.mockResolvedValue(
      pendingInvitation,
    );

    const result = await acceptOrganizationInvitation({
      environmentId: "env_123",
      userId: "user_456",
      token: "A".repeat(43),
    });

    expect(result).toMatchObject({
      membership: {
        organizationId: "org_123",
        userId: "user_456",
        role: "MEMBER",
      },
      organization: { id: "org_123", slug: "acme" },
    });

    expect(mocks.tx.organizationInvitation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "inv_123",
          status: "PENDING",
          expiresAt: { gt: expect.any(Date) },
        }),
        data: expect.objectContaining({ status: "ACCEPTED" }),
      }),
    );

    expect(mocks.tx.organizationMember.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          organizationId: "org_123",
          userId: "user_456",
          role: "MEMBER",
        },
      }),
    );
  });
});