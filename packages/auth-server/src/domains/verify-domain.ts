import { Resolver } from "node:dns/promises";
import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";
import { verifyDomainVerificationToken } from "./verification-token";
import { isPublicDnsHostname } from "./hostname";


const DNS_LOOKUP_TIMEOUT_MS = 5_000;

async function resolveTxtWithTimeout(hostname: string): Promise<string[][]> {
  const resolver = new Resolver();

  let timeout: ReturnType<typeof setTimeout> | undefined;

  const lookup = resolver.resolveTxt(hostname);

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      resolver.cancel();

      const error = Object.assign(
        new Error("DNS lookup timed out."),
        { code: "ETIMEDOUT" },
      );

      reject(error);
    }, DNS_LOOKUP_TIMEOUT_MS);
  });

  try {
    return await Promise.race([lookup, timeoutPromise]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

export class VerifyDomainError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "ALREADY_VERIFIED"
      | "NOT_REQUESTED"
      | "EXPIRED"
      | "DNS_RECORD_NOT_FOUND"
      | "DNS_LOOKUP_FAILED"
      | "CHALLENGE_REPLACED",
  ) {
    super(message);
    this.name = "VerifyDomainError";
  }
}

export async function verifyDomain(input: {
  userId: string;
  domainId: string;
}) {
  const userId = input.userId?.trim();
  const domainId = input.domainId?.trim();

  if (!userId || !domainId) {
    throw new VerifyDomainError(
      "A user ID and domain ID are required.",
      "INVALID_INPUT",
    );
  }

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
      verificationTokenHash: true,
      verificationExpiresAt: true,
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
    throw new VerifyDomainError("Domain not found.", "NOT_FOUND");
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
    throw new VerifyDomainError("Domain not found.", "NOT_FOUND");
  }

  if (!hasWorkspacePermission(membership.role, "domains.manage")) {
    throw new VerifyDomainError(
      "You do not have permission to verify this domain.",
      "FORBIDDEN",
    );
  }

  if (!isPublicDnsHostname(domain.hostname)) {
    throw new VerifyDomainError(
      "Only publicly resolvable domain hostnames can be verified.",
      "INVALID_INPUT",
    );
  }
  if (domain.isVerified) {
    throw new VerifyDomainError(
      "This domain is already verified.",
      "ALREADY_VERIFIED",
    );
  }

  if (!domain.verificationTokenHash || !domain.verificationExpiresAt) {
    throw new VerifyDomainError(
      "Request domain verification before checking DNS.",
      "NOT_REQUESTED",
    );
  }

  const now = new Date();

  if (domain.verificationExpiresAt <= now) {
    await prisma.domain.updateMany({
      where: {
        id: domain.id,
        isVerified: false,
        verificationTokenHash: domain.verificationTokenHash,
      },
      data: {
        verificationTokenHash: null,
        verificationExpiresAt: null,
        verificationRequestedAt: null,
      },
    });

    throw new VerifyDomainError(
      "The verification challenge has expired. Request a new one.",
      "EXPIRED",
    );
  }

  const recordName = `_knock-challenge.${domain.hostname}`;

  let records: string[][];

  try {
    records = await resolveTxtWithTimeout(recordName);
  } catch (error) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error
        ? String(error.code)
        : "";

    if (["ENODATA", "ENOTFOUND", "ENOTIMP"].includes(code)) {
      throw new VerifyDomainError(
        "The verification TXT record was not found. Check your DNS settings and try again.",
        "DNS_RECORD_NOT_FOUND",
      );
    }

    throw new VerifyDomainError(
      "DNS lookup failed temporarily. Please try again later.",
      "DNS_LOOKUP_FAILED",
    );
  }

  const expectedPrefix = "knock-verification=";

  const matchingToken = records
    .map((chunks) => chunks.join(""))
    .filter((value) => value.startsWith(expectedPrefix))
    .map((value) => value.slice(expectedPrefix.length))
    .find((token) =>
      verifyDomainVerificationToken(
        token,
        domain.verificationTokenHash!,
      ),
    );

  if (!matchingToken) {
    throw new VerifyDomainError(
      "The TXT record exists, but its verification value does not match. Check the record and try again.",
      "DNS_RECORD_NOT_FOUND",
    );
  }

  const result = await prisma.domain.updateMany({
    where: {
      id: domain.id,
      isVerified: false,
      verificationTokenHash: domain.verificationTokenHash,
      verificationExpiresAt: { gt: now },
    },
    data: {
      isVerified: true,
      verifiedAt: now,
      verificationTokenHash: null,
      verificationExpiresAt: null,
      verificationRequestedAt: null,
    },
  });

  if (result.count !== 1) {
    const latest = await prisma.domain.findUnique({
      where: { id: domain.id },
      select: {
        isVerified: true,
        verificationExpiresAt: true,
      },
    });

    if (latest?.isVerified) {
      throw new VerifyDomainError(
        "This domain has already been verified.",
        "ALREADY_VERIFIED",
      );
    }

    if (
      !latest?.verificationExpiresAt ||
      latest.verificationExpiresAt <= new Date()
    ) {
      throw new VerifyDomainError(
        "The verification challenge has expired. Request a new one.",
        "EXPIRED",
      );
    }

    throw new VerifyDomainError(
      "The verification challenge changed. Request a new one.",
      "CHALLENGE_REPLACED",
    );
  }

  return {
    domainId: domain.id,
    hostname: domain.hostname,
    isVerified: true,
    verifiedAt: now,
  };
}
