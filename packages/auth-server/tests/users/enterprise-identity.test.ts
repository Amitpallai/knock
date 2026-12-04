import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    organizationSsoConnection: { findFirst: vi.fn() },
    authIdentity: { findUnique: vi.fn() },
    authUser: { findFirst: vi.fn() },
    organizationMember: {
      findUnique: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  tx: {
    authUser: {
      update: vi.fn(),
      create: vi.fn(),
    },
    authIdentity: { create: vi.fn() },
    organizationMember: {
      findUnique: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
    },
  },
  createSession: vi.fn(),
  createMfaChallenge: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("../../src/sessions/create-session", () => ({
  createSession: mocks.createSession,
}));

vi.mock("../../src/mfa/challenges", () => ({
  createMfaChallenge: mocks.createMfaChallenge,
}));

import {
  signInWithEnterpriseIdentity,
} from "../../src/users/enterprise-identity";

const environmentId = "env_test_123";
const organizationId = "org_test_123";
const userId = "user_test_123";

const input = {
  environmentId,
  organizationId,
  protocol: "OIDC" as const,
  providerUserId: "oidc-subject-123",
  email: "User@Example.com",
  emailVerified: true,
  firstName: "Test",
  lastName: "User",
  ipAddress: "127.0.0.1",
  userAgent: "Vitest",
};

const account = {
  id: userId,
  environmentId,
  email: "user@example.com",
  username: null,
  firstName: "Test",
  lastName: "User",
  imageUrl: null,
  emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
};

function setupTransaction() {
  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );

  mocks.tx.authUser.update.mockResolvedValue(account);
  mocks.tx.authUser.create.mockResolvedValue(account);
  mocks.tx.authIdentity.create.mockResolvedValue({
    id: "identity_test_123",
  });
  mocks.tx.organizationMember.create.mockResolvedValue({
    id: "membership_test_123",
  });
  mocks.tx.organizationMember.upsert.mockResolvedValue({
    id: "membership_test_123",
  });
}

describe("enterprise identity sign-in", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setupTransaction();

    mocks.prisma.organizationSsoConnection.findFirst.mockResolvedValue({
      jitProvisioning: false,
    });

    mocks.prisma.authIdentity.findUnique.mockResolvedValue(null);
    mocks.prisma.authUser.findFirst.mockResolvedValue({
      id: userId,
      disabledAt: null,
    });

    mocks.prisma.organizationMember.findUnique.mockResolvedValue(null);
    mocks.prisma.organizationMember.create.mockResolvedValue({
      id: "membership_test_123",
    });
    mocks.tx.organizationMember.findUnique.mockResolvedValue(null);
    mocks.tx.organizationMember.create.mockResolvedValue({
      id: "membership_test_123",
    });

    mocks.createSession.mockResolvedValue({
      token: "session-token",
      session: { id: "session_test_123" },
    });
  });

  it("rejects a non-member without changing the account or creating an identity when JIT is disabled", async () => {
    await expect(
      signInWithEnterpriseIdentity(input),
    ).rejects.toMatchObject({
      code: "MEMBERSHIP_REQUIRED",
    });

    expect(mocks.tx.authUser.update).not.toHaveBeenCalled();
    expect(mocks.tx.authUser.create).not.toHaveBeenCalled();
    expect(mocks.tx.authIdentity.create).not.toHaveBeenCalled();
    expect(mocks.tx.organizationMember.create).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("allows an existing organization member to sign in when JIT is disabled", async () => {
    mocks.prisma.organizationMember.findUnique.mockResolvedValue({
      id: "membership_test_123",
    });
    mocks.tx.organizationMember.findUnique.mockResolvedValue({
      id: "membership_test_123",
    });

    const result = await signInWithEnterpriseIdentity(input);

    expect(result).toMatchObject({
      mfaRequired: false,
      user: { id: userId, environmentId },
      session: { token: "session-token" },
    });

    expect(mocks.tx.authUser.update).toHaveBeenCalledOnce();
    expect(mocks.tx.authIdentity.create).toHaveBeenCalledOnce();
    expect(mocks.tx.organizationMember.create).not.toHaveBeenCalled();
    expect(mocks.createSession).toHaveBeenCalledOnce();
  });

  it("creates the account, identity, and organization membership atomically when JIT is enabled", async () => {
    mocks.prisma.organizationSsoConnection.findFirst.mockResolvedValue({
      jitProvisioning: true,
    });
    mocks.prisma.authUser.findFirst.mockResolvedValue(null);

    const result = await signInWithEnterpriseIdentity(input);

    expect(result).toMatchObject({
      mfaRequired: false,
      user: { id: userId, environmentId },
    });

    expect(mocks.tx.authUser.create).toHaveBeenCalledOnce();
    expect(mocks.tx.authIdentity.create).toHaveBeenCalledOnce();
    expect(mocks.tx.organizationMember.upsert).toHaveBeenCalledWith({
      where: {
        organizationId_userId: {
          organizationId,
          userId,
        },
      },
      create: {
        organizationId,
        userId,
        role: "MEMBER",
      },
      update: {},
    });
    expect(mocks.prisma.$transaction).toHaveBeenCalledOnce();
  });

  it("rejects an already-linked non-member when JIT is disabled", async () => {
    mocks.prisma.authIdentity.findUnique.mockResolvedValue({
      user: {
        ...account,
        disabledAt: null,
        mfaCredential: null,
      },
    });

    await expect(
      signInWithEnterpriseIdentity(input),
    ).rejects.toMatchObject({
      code: "MEMBERSHIP_REQUIRED",
    });

    expect(mocks.prisma.$transaction).toHaveBeenCalledOnce();
    expect(mocks.tx.organizationMember.findUnique).toHaveBeenCalledOnce();
    expect(mocks.tx.organizationMember.upsert).not.toHaveBeenCalled();
    expect(mocks.tx.authIdentity.create).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("adds membership for an already-linked identity when JIT is enabled", async () => {
    mocks.prisma.organizationSsoConnection.findFirst.mockResolvedValue({
      jitProvisioning: true,
    });

    mocks.prisma.authIdentity.findUnique.mockResolvedValue({
      user: {
        ...account,
        disabledAt: null,
        mfaCredential: null,
      },
    });

    const result = await signInWithEnterpriseIdentity(input);

    expect(result).toMatchObject({
      mfaRequired: false,
      user: { id: userId, environmentId },
      session: { token: "session-token" },
    });

    expect(mocks.prisma.$transaction).toHaveBeenCalledOnce();
    expect(mocks.tx.organizationMember.upsert).toHaveBeenCalledWith({
      where: {
        organizationId_userId: {
          organizationId,
          userId,
        },
      },
      create: {
        organizationId,
        userId,
        role: "MEMBER",
      },
      update: {},
    });
    expect(mocks.createSession).toHaveBeenCalledOnce();
  });
});
