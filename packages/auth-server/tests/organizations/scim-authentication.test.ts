import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  consumeRateLimit: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    organizationScimToken: {
      findUnique: mocks.findUnique,
      updateMany: mocks.updateMany,
    },
  },
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

import {
  authenticateOrganizationScimToken,
  OrganizationScimError,
} from "../../src/organizations/scim";

const token = `scim_${"a".repeat(43)}`;

describe("SCIM token authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findUnique.mockResolvedValue({
      id: "token_123",
      organizationId: "org_123",
      environmentId: "env_123",
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
    });
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.consumeRateLimit.mockResolvedValue({ allowed: true });
  });

  it("rejects a token issued for a different organization", async () => {
    await expect(
      authenticateOrganizationScimToken({
        token,
        organizationId: "org_other",
      }),
    ).rejects.toMatchObject({ code: "TOKEN_INVALID" });

    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("rejects revoked or expired tokens before updating usage", async () => {
    mocks.findUnique.mockResolvedValueOnce({
      id: "token_123",
      organizationId: "org_123",
      environmentId: "env_123",
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: new Date(),
    });

    await expect(
      authenticateOrganizationScimToken({ token, organizationId: "org_123" }),
    ).rejects.toMatchObject({ code: "TOKEN_REVOKED" });

    mocks.findUnique.mockResolvedValueOnce({
      id: "token_123",
      organizationId: "org_123",
      environmentId: "env_123",
      expiresAt: new Date(Date.now() - 1),
      revokedAt: null,
    });

    await expect(
      authenticateOrganizationScimToken({ token, organizationId: "org_123" }),
    ).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a token revoked between lookup and use", async () => {
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      authenticateOrganizationScimToken({ token, organizationId: "org_123" }),
    ).rejects.toMatchObject({ code: "TOKEN_INVALID" });
    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("returns the token's tenant scope after updating last-used time", async () => {
    await expect(
      authenticateOrganizationScimToken({ token, organizationId: "org_123" }),
    ).resolves.toEqual({
      organizationId: "org_123",
      environmentId: "env_123",
    });
    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org_123",
          revokedAt: null,
        }),
        data: expect.objectContaining({ lastUsedAt: expect.any(Date) }),
      }),
    );
  });

  it("enforces the token rate limit", async () => {
    mocks.consumeRateLimit.mockResolvedValueOnce({ allowed: false });

    await expect(
      authenticateOrganizationScimToken({ token, organizationId: "org_123" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(mocks.consumeRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ identifier: "token_123" }),
    );
  });

  it("rejects malformed tokens without querying the database", async () => {
    await expect(
      authenticateOrganizationScimToken({
        token: "not-a-token",
        organizationId: "org_123",
      }),
    ).rejects.toBeInstanceOf(OrganizationScimError);
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });
});
