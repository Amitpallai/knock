import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    domain: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    workspaceMember: {
      findUnique: vi.fn(),
    },
  },
  resolveTxt: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: mocks.prisma,
}));

vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolveTxt = mocks.resolveTxt;
    cancel = mocks.cancel;
  },
}));

import {
  verifyDomain,
} from "../../src/domains/verify-domain";

import {
  hashDomainVerificationToken,
} from "../../src/domains/verification-token";

const TOKEN = "A".repeat(43);
const TOKEN_HASH = hashDomainVerificationToken(TOKEN);

const authorizedDomain = {
  id: "domain_123",
  hostname: "auth.example.com",
  isVerified: false,
  verificationTokenHash: TOKEN_HASH,
  verificationExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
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
  mocks.prisma.domain.findFirst.mockResolvedValue({
    ...authorizedDomain,
    verificationExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  mocks.prisma.workspaceMember.findUnique.mockResolvedValue(
    ownerMembership,
  );

  mocks.prisma.domain.updateMany.mockResolvedValue({
    count: 1,
  });

  mocks.prisma.domain.findUnique.mockResolvedValue({
    isVerified: false,
    verificationExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  mocks.resolveTxt.mockResolvedValue([
    [`knock-verification=${TOKEN}`],
  ]);
}

describe("verifyDomain", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    configureAuthorizedDomain();
  });

  it("rejects missing user or domain identifiers", async () => {
    await expect(
      verifyDomain({
        userId: "",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.prisma.domain.findFirst).not.toHaveBeenCalled();
    expect(mocks.resolveTxt).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when the domain is inaccessible", async () => {
    mocks.prisma.domain.findFirst.mockResolvedValue(null);

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect(mocks.resolveTxt).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when workspace membership is missing", async () => {
    mocks.prisma.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect(mocks.resolveTxt).not.toHaveBeenCalled();
  });

  it("rejects users without domain-management permission", async () => {
    mocks.prisma.workspaceMember.findUnique.mockResolvedValue({
      role: "VIEWER",
    });

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    expect(mocks.resolveTxt).not.toHaveBeenCalled();
  });

  it("rejects private or reserved hostnames", async () => {
    mocks.prisma.domain.findFirst.mockResolvedValue({
      ...authorizedDomain,
      hostname: "service.internal",
    });

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });

    expect(mocks.resolveTxt).not.toHaveBeenCalled();
  });

  it("rejects domains that are already verified", async () => {
    mocks.prisma.domain.findFirst.mockResolvedValue({
      ...authorizedDomain,
      isVerified: true,
    });

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "ALREADY_VERIFIED",
    });

    expect(mocks.resolveTxt).not.toHaveBeenCalled();
  });

  it("rejects domains without a verification challenge", async () => {
    mocks.prisma.domain.findFirst.mockResolvedValue({
      ...authorizedDomain,
      verificationTokenHash: null,
      verificationExpiresAt: null,
    });

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "NOT_REQUESTED",
    });

    expect(mocks.resolveTxt).not.toHaveBeenCalled();
  });

  it("expires an old challenge and clears its stored values", async () => {
    mocks.prisma.domain.findFirst.mockResolvedValue({
      ...authorizedDomain,
      verificationExpiresAt: new Date(Date.now() - 60_000),
    });

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "EXPIRED",
    });

    expect(mocks.prisma.domain.updateMany).toHaveBeenCalledWith({
      where: {
        id: "domain_123",
        isVerified: false,
        verificationTokenHash: TOKEN_HASH,
      },
      data: {
        verificationTokenHash: null,
        verificationExpiresAt: null,
        verificationRequestedAt: null,
      },
    });

    expect(mocks.resolveTxt).not.toHaveBeenCalled();
  });

  it("returns DNS_RECORD_NOT_FOUND when the TXT record does not exist", async () => {
    const dnsError = Object.assign(new Error("No data"), {
      code: "ENODATA",
    });

    mocks.resolveTxt.mockRejectedValue(dnsError);

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "DNS_RECORD_NOT_FOUND",
    });

    expect(mocks.resolveTxt).toHaveBeenCalledWith(
      "_knock-challenge.auth.example.com",
    );
  });

  it("returns DNS_LOOKUP_FAILED for temporary DNS errors", async () => {
    const dnsError = Object.assign(new Error("DNS server unavailable"), {
      code: "ESERVFAIL",
    });

    mocks.resolveTxt.mockRejectedValue(dnsError);

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "DNS_LOOKUP_FAILED",
    });
  });

  it("rejects TXT records containing an incorrect token", async () => {
    mocks.resolveTxt.mockResolvedValue([
      ["knock-verification=incorrect-token"],
    ]);

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "DNS_RECORD_NOT_FOUND",
    });

    expect(mocks.prisma.domain.updateMany).not.toHaveBeenCalled();
  });

  it("rejects TXT records without the Knock verification prefix", async () => {
    mocks.resolveTxt.mockResolvedValue([
      ["some-other-verification=value"],
    ]);

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "DNS_RECORD_NOT_FOUND",
    });

    expect(mocks.prisma.domain.updateMany).not.toHaveBeenCalled();
  });

  it("successfully verifies a domain using a valid TXT record", async () => {
    mocks.resolveTxt.mockResolvedValue([
      ["knock-verification=", TOKEN.slice(0, 20), TOKEN.slice(20)],
    ]);

    const result = await verifyDomain({
      userId: "user_123",
      domainId: "domain_123",
    });

    expect(result).toMatchObject({
      domainId: "domain_123",
      hostname: "auth.example.com",
      isVerified: true,
    });

    expect(result.verifiedAt).toBeInstanceOf(Date);

    expect(mocks.prisma.domain.updateMany).toHaveBeenCalledWith({
      where: {
        id: "domain_123",
        isVerified: false,
        verificationTokenHash: TOKEN_HASH,
        verificationExpiresAt: {
          gt: expect.any(Date),
        },
      },
      data: {
        isVerified: true,
        verifiedAt: expect.any(Date),
        verificationTokenHash: null,
        verificationExpiresAt: null,
        verificationRequestedAt: null,
      },
    });
  });

  it("returns ALREADY_VERIFIED when another request wins the verification race", async () => {
    mocks.prisma.domain.updateMany.mockResolvedValue({
      count: 0,
    });

    mocks.prisma.domain.findUnique.mockResolvedValue({
      isVerified: true,
      verificationExpiresAt: null,
    });

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "ALREADY_VERIFIED",
    });
  });

  it("returns EXPIRED when the challenge expires during DNS verification", async () => {
    mocks.prisma.domain.updateMany.mockResolvedValue({
      count: 0,
    });

    mocks.prisma.domain.findUnique.mockResolvedValue({
      isVerified: false,
      verificationExpiresAt: new Date(Date.now() - 60_000),
    });

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "EXPIRED",
    });
  });

  it("returns CHALLENGE_REPLACED when another challenge replaces the current one", async () => {
    mocks.prisma.domain.updateMany.mockResolvedValue({
      count: 0,
    });

    mocks.prisma.domain.findUnique.mockResolvedValue({
      isVerified: false,
      verificationExpiresAt: new Date(Date.now() + 60_000),
    });

    await expect(
      verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      }),
    ).rejects.toMatchObject({
      code: "CHALLENGE_REPLACED",
    });
  });

  it("cancels DNS resolution when the lookup times out", async () => {
    vi.useFakeTimers();

    try {
      mocks.resolveTxt.mockReturnValue(
        new Promise<string[][]>(() => {}),
      );

      const verification = verifyDomain({
        userId: "user_123",
        domainId: "domain_123",
      });

      const rejection = expect(verification).rejects.toMatchObject({
        code: "DNS_LOOKUP_FAILED",
      });

      await vi.advanceTimersByTimeAsync(5_000);

      await rejection;

      expect(mocks.cancel).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});