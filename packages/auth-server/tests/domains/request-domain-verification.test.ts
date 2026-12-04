import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    domain: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    workspaceMember: {
      findUnique: vi.fn(),
    },
  };

  const prisma = {
    domain: {
      findFirst: vi.fn(),
    },
    workspaceMember: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  return {
    prisma,
    tx,
    consumeRateLimit: vi.fn(),
  };
});

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

import {
  requestDomainVerification,
  RequestDomainVerificationError,
} from "../../src/domains/request-domain-verification";
import { RateLimitExceededError } from "../../src/errors/rate-limit-exceeded";

const domain = {
  id: "domain_123",
  hostname: "auth.example.com",
  isVerified: false,
  environment: {
    application: {
      workspaceId: "workspace_123",
    },
  },
};

const ownerMembership = {
  role: "OWNER",
};

function configureAuthorizedDomain() {
  mocks.prisma.domain.findFirst.mockResolvedValue(domain);
  mocks.prisma.workspaceMember.findUnique.mockResolvedValue(ownerMembership);

  mocks.tx.domain.findFirst.mockResolvedValue(domain);
  mocks.tx.workspaceMember.findUnique.mockResolvedValue(ownerMembership);
  mocks.tx.domain.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.domain.update.mockResolvedValue({});

  mocks.prisma.$transaction.mockImplementation(
    async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx),
  );

  mocks.consumeRateLimit.mockResolvedValue({
    allowed: true,
    limit: 10,
    remaining: 9,
    retryAfterSeconds: 0,
  });
}

describe("requestDomainVerification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureAuthorizedDomain();
  });

  it("rejects missing user or domain identifiers", async () => {
    await expect(
      requestDomainVerification({
        userId: "",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.domain.findFirst).not.toHaveBeenCalled();
    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when the domain is not accessible", async () => {
    mocks.prisma.domain.findFirst.mockResolvedValue(null);

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when workspace membership is missing", async () => {
    mocks.prisma.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("rejects users whose workspace role cannot manage domains", async () => {
    mocks.prisma.workspaceMember.findUnique.mockResolvedValue({
      role: "VIEWER",
    });

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("rejects already verified domains", async () => {
    mocks.prisma.domain.findFirst.mockResolvedValue({
      ...domain,
      isVerified: true,
    });

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "ALREADY_VERIFIED",
    });

    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("rejects non-public hostnames before consuming rate limits", async () => {
    mocks.prisma.domain.findFirst.mockResolvedValue({
      ...domain,
      hostname: "service.internal",
    });

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.consumeRateLimit).not.toHaveBeenCalled();
  });

  it("rejects requests when the user rate limit is exhausted", async () => {
    mocks.consumeRateLimit.mockResolvedValueOnce({
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 120,
    });

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toBeInstanceOf(RateLimitExceededError);

    expect(mocks.consumeRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects requests when the domain rate limit is exhausted", async () => {
    mocks.consumeRateLimit
      .mockResolvedValueOnce({
        allowed: true,
        limit: 10,
        remaining: 9,
        retryAfterSeconds: 0,
      })
      .mockResolvedValueOnce({
        allowed: false,
        limit: 5,
        remaining: 0,
        retryAfterSeconds: 300,
      });

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toBeInstanceOf(RateLimitExceededError);

    expect(mocks.consumeRateLimit).toHaveBeenCalledTimes(2);
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a request when the atomic cooldown claim fails", async () => {
    mocks.tx.domain.updateMany.mockResolvedValue({ count: 0 });
    mocks.tx.domain.findUnique.mockResolvedValue({
      isVerified: false,
      verificationRequestedAt: new Date(),
    });

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "COOLDOWN",
      retryAfterSeconds: expect.any(Number),
    });

    expect(mocks.tx.domain.update).not.toHaveBeenCalled();
  });

  it("creates a TXT challenge after a successful cooldown claim", async () => {
    const result = await requestDomainVerification({
      userId: "user_123",
      domainId: "domain_123",
    });

    expect(result.domainId).toBe("domain_123");
    expect(result.hostname).toBe("auth.example.com");
    expect(result.record.type).toBe("TXT");
    expect(result.record.name).toBe(
      "_knock-challenge.auth.example.com",
    );
    expect(result.record.value).toMatch(
      /^knock-verification=[A-Za-z0-9_-]{43}$/,
    );
    expect(result.record.ttl).toBe(300);

    expect(mocks.tx.domain.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.tx.domain.update).toHaveBeenCalledTimes(1);

    const updateCall = mocks.tx.domain.update.mock.calls[0][0];

    expect(updateCall.data.verificationTokenHash).toMatch(
      /^[a-f0-9]{64}$/,
    );
    expect(updateCall.data.verificationExpiresAt).toBeInstanceOf(Date);
  });

  it("rechecks authorization inside the transaction", async () => {
    mocks.tx.workspaceMember.findUnique.mockResolvedValue({
      role: "VIEWER",
    });

    await expect(
      requestDomainVerification({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toBeInstanceOf(RequestDomainVerificationError);

    expect(mocks.tx.domain.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.domain.update).not.toHaveBeenCalled();
  });
});