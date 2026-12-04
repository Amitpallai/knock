import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";
import { isPublicDnsHostname } from "./hostname";
import { consumeRateLimit } from "../redis/rate-limit";
import { RateLimitExceededError } from "../errors/rate-limit-exceeded";
import { generateDomainVerificationToken } from "./verification-token";


export const DOMAIN_VERIFICATION_COOLDOWN_MS = 60 * 1000;

export class RequestDomainVerificationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "ALREADY_VERIFIED"
      | "COOLDOWN",
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "RequestDomainVerificationError";
  }
}

export async function requestDomainVerification(input: {
  userId: string;
  domainId: string;
}) {
  const userId = input.userId?.trim();
  const domainId = input.domainId?.trim();

  if (!userId || !domainId) {
    throw new RequestDomainVerificationError(
      "A valid user and domain are required.",
      "INVALID_INPUT",
    );
  }

  // Initial authorization check before consuming rate-limit capacity.
  const domain = await prisma.domain.findFirst({
    where: {
      id: domainId,
      environment: {
        application: {
          workspace: {
            members: { some: { userId } },
          },
        },
      },
    },
    select: {
      id: true,
      hostname: true,
      isVerified: true,
      environment: {
        select: {
          application: {
            select: { workspaceId: true },
          },
        },
      },
    },
  });

  if (!domain) {
    throw new RequestDomainVerificationError(
      "Domain not found.",
      "NOT_FOUND",
    );
  }

  const membership = await prisma.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId: domain.environment.application.workspaceId,
        userId,
      },
    },
    select: { role: true },
  });

  if (!membership) {
    throw new RequestDomainVerificationError(
      "Domain not found.",
      "NOT_FOUND",
    );
  }

  if (!hasWorkspacePermission(membership.role, "domains.manage")) {
    throw new RequestDomainVerificationError(
      "Your workspace role cannot manage domains.",
      "FORBIDDEN",
    );
  }

  if (!isPublicDnsHostname(domain.hostname)) {
    throw new RequestDomainVerificationError(
      "Only publicly resolvable domain hostnames can be verified.",
      "INVALID_INPUT",
    );
  }
  if (domain.isVerified) {
    throw new RequestDomainVerificationError(
      "This domain is already verified.",
      "ALREADY_VERIFIED",
    );
  }

  // Separate limits for each authenticated user and individual domain.
  const userLimit = await consumeRateLimit({
    namespace: "domain-verification:user",
    identifier: userId,
    limit: 10,
    windowSeconds: 3600,
  });

  if (!userLimit.allowed) {
    throw new RateLimitExceededError(
      userLimit.limit,
      userLimit.retryAfterSeconds,
    );
  }

  const domainLimit = await consumeRateLimit({
    namespace: "domain-verification:domain",
    identifier: domainId,
    limit: 5,
    windowSeconds: 3600,
  });

  if (!domainLimit.allowed) {
    throw new RateLimitExceededError(
      domainLimit.limit,
      domainLimit.retryAfterSeconds,
    );
  }

  const now = new Date();
  const cooldownCutoff = new Date(
    now.getTime() - DOMAIN_VERIFICATION_COOLDOWN_MS,
  );

  return prisma.$transaction(async (tx) => {
    // Recheck authorization inside the transaction.
    const currentDomain = await tx.domain.findFirst({
      where: {
        id: domainId,
        environment: {
          application: {
            workspace: {
              members: { some: { userId } },
            },
          },
        },
      },
      select: {
        id: true,
        hostname: true,
        isVerified: true,
        environment: {
          select: {
            application: {
              select: { workspaceId: true },
            },
          },
        },
      },
    });

    if (!currentDomain) {
      throw new RequestDomainVerificationError(
        "Domain not found.",
        "NOT_FOUND",
      );
    }

    const currentMembership = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: currentDomain.environment.application.workspaceId,
          userId,
        },
      },
      select: { role: true },
    });

    if (!currentMembership) {
      throw new RequestDomainVerificationError(
        "Domain not found.",
        "NOT_FOUND",
      );
    }

    if (!hasWorkspacePermission(currentMembership.role, "domains.manage")) {
      throw new RequestDomainVerificationError(
        "Your workspace role cannot manage domains.",
        "FORBIDDEN",
      );
    }

    if (currentDomain.isVerified) {
      throw new RequestDomainVerificationError(
        "This domain is already verified.",
        "ALREADY_VERIFIED",
      );
    }

    // Atomically claim the cooldown. Concurrent requests cannot both win.
    const claimed = await tx.domain.updateMany({
      where: {
        id: currentDomain.id,
        isVerified: false,
        OR: [
          { verificationRequestedAt: null },
          { verificationRequestedAt: { lt: cooldownCutoff } },
        ],
      },
      data: {
        verificationRequestedAt: now,
      },
    });

    if (claimed.count !== 1) {
      const latest = await tx.domain.findUnique({
        where: { id: currentDomain.id },
        select: {
          isVerified: true,
          verificationRequestedAt: true,
        },
      });

      if (!latest) {
        throw new RequestDomainVerificationError(
          "Domain not found.",
          "NOT_FOUND",
        );
      }

      if (latest.isVerified) {
        throw new RequestDomainVerificationError(
          "This domain is already verified.",
          "ALREADY_VERIFIED",
        );
      }

      const retryAfterSeconds = Math.max(
        1,
        Math.ceil(
          (
            (latest.verificationRequestedAt?.getTime() ?? now.getTime()) +
            DOMAIN_VERIFICATION_COOLDOWN_MS -
            now.getTime()
          ) / 1000,
        ),
      );

      throw new RequestDomainVerificationError(
        "Please wait before requesting another verification challenge.",
        "COOLDOWN",
        retryAfterSeconds,
      );
    }

    // Generate the challenge only after the atomic claim succeeds.
    const generated = generateDomainVerificationToken(now);

    await tx.domain.update({
      where: { id: currentDomain.id },
      data: {
        verificationTokenHash: generated.tokenHash,
        verificationExpiresAt: generated.expiresAt,
      },
    });

    return {
      domainId: currentDomain.id,
      hostname: currentDomain.hostname,
      record: {
        type: "TXT" as const,
        name: `_knock-challenge.${currentDomain.hostname}`,
        value: `knock-verification=${generated.token}`,
        ttl: 300,
      },
      expiresAt: generated.expiresAt,
    };
  });
}
