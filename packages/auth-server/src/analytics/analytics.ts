import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";

type EventOutcome = "SUCCESS" | "FAILURE" | "MFA_REQUIRED";
type EventType = "SIGN_IN" | "SIGN_UP";

export class AuthenticationAnalyticsError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN",
  ) {
    super(message);
    this.name = "AuthenticationAnalyticsError";
  }
}

function requiredId(value: string, label: string): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > 128
  ) {
    throw new AuthenticationAnalyticsError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }
  return value.trim();
}

export async function recordAuthenticationAnalyticsEvent(input: {
  environmentId: string;
  eventType: EventType;
  outcome: EventOutcome;
  source: string;
  userId?: string;
  durationMs?: number;
}) {
  const environmentId = requiredId(input.environmentId, "environment ID");

  if (
    !["SIGN_IN", "SIGN_UP"].includes(input.eventType) ||
    !["SUCCESS", "FAILURE", "MFA_REQUIRED"].includes(input.outcome) ||
    typeof input.source !== "string" ||
    !/^[A-Z_]{1,50}$/.test(input.source) ||
    (input.userId !== undefined &&
      (typeof input.userId !== "string" ||
        !input.userId.trim() ||
        input.userId.length > 128)) ||
    (input.durationMs !== undefined &&
      (!Number.isSafeInteger(input.durationMs) ||
        input.durationMs < 0 ||
        input.durationMs > 120_000))
  ) {
    throw new AuthenticationAnalyticsError(
      "The authentication analytics event is invalid.",
      "INVALID_INPUT",
    );
  }

  return prisma.authAnalyticsEvent.create({
    data: {
      environmentId,
      eventType: input.eventType,
      outcome: input.outcome,
      source: input.source,
      userId: input.userId?.trim(),
      durationMs: input.durationMs,
    },
    select: { id: true },
  });
}

async function requireAnalyticsAccess(input: {
  userId: string;
  environmentId: string;
  permission: "analytics.read" | "analytics.manage";
}) {
  const environment = await prisma.environment.findFirst({
    where: {
      id: input.environmentId,
      application: {
        workspace: { members: { some: { userId: input.userId } } },
      },
    },
    select: {
      id: true,
      analyticsRetentionDays: true,
      application: {
        select: {
          workspace: {
            select: {
              members: {
                where: { userId: input.userId },
                take: 1,
                select: { role: true },
              },
            },
          },
        },
      },
    },
  });

  if (!environment) {
    throw new AuthenticationAnalyticsError(
      "Environment not found or access denied.",
      "NOT_FOUND",
    );
  }

  const role = environment.application.workspace.members[0]?.role;
  if (!role || !hasWorkspacePermission(role, input.permission)) {
    throw new AuthenticationAnalyticsError(
      "Your workspace role cannot access this analytics operation.",
      "FORBIDDEN",
    );
  }

  return environment;
}

export async function getAuthenticationAnalytics(input: {
  userId: string;
  environmentId: string;
  days?: number;
}) {
  const userId = requiredId(input.userId, "user ID");
  const environmentId = requiredId(input.environmentId, "environment ID");
  const environment = await requireAnalyticsAccess({
    userId,
    environmentId,
    permission: "analytics.read",
  });
  const days = input.days ?? environment.analyticsRetentionDays;

  if (
    !Number.isSafeInteger(days) ||
    days < 1 ||
    days > environment.analyticsRetentionDays
  ) {
    throw new AuthenticationAnalyticsError(
      `Select a period from 1 to ${environment.analyticsRetentionDays} days.`,
      "INVALID_INPUT",
    );
  }

  const now = new Date();
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const retentionStart = new Date(
    now.getTime() - environment.analyticsRetentionDays * 24 * 60 * 60 * 1000,
  );

  await prisma.authAnalyticsEvent.deleteMany({
    where: { environmentId, createdAt: { lt: retentionStart } },
  });

  const where = { environmentId, createdAt: { gte: start } };
  const [
    eventBuckets,
    users,
    activeSessions,
    organizations,
    mfaUsers,
    passkeyUsers,
    socialIdentities,
  ] = await Promise.all([
    prisma.authAnalyticsEvent.groupBy({
      by: ["eventType", "outcome"],
      where,
      _count: { _all: true },
    }),
    prisma.authUser.count({
      where: { environmentId, deletedAt: null },
    }),
    prisma.authSession.count({
      where: {
        environmentId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
    }),
    prisma.organization.count({ where: { environmentId } }),
    prisma.authMfaCredential.count({
      where: {
        enabledAt: { not: null },
        user: { environmentId, deletedAt: null },
      },
    }),
    prisma.authUser.count({
      where: {
        environmentId,
        deletedAt: null,
        passkeys: { some: {} },
      },
    }),
    prisma.authIdentity.count({
      where: {
        environmentId,
        provider: { in: ["google", "github"] },
      },
    }),
  ]);

  const events = eventBuckets.map((bucket) => ({
    eventType: bucket.eventType,
    outcome: bucket.outcome,
    count: bucket._count._all,
  }));
  const countEvent = (eventType: EventType, outcome: EventOutcome) =>
    events.find(
      (event) =>
        event.eventType === eventType && event.outcome === outcome,
    )?.count ?? 0;

  return {
    environmentId,
    periodDays: days,
    retentionDays: environment.analyticsRetentionDays,
    generatedAt: now,
    totals: {
      users,
      activeSessions,
      organizations,
      mfaUsers,
      passkeyUsers,
      socialIdentities,
    },
    events,
    signIn: {
      successes: countEvent("SIGN_IN", "SUCCESS"),
      failures: countEvent("SIGN_IN", "FAILURE"),
      mfaRequired: countEvent("SIGN_IN", "MFA_REQUIRED"),
    },
    signUp: {
      successes: countEvent("SIGN_UP", "SUCCESS"),
      failures: countEvent("SIGN_UP", "FAILURE"),
    },
  };
}

export async function updateAnalyticsRetention(input: {
  userId: string;
  environmentId: string;
  retentionDays: number;
}) {
  const userId = requiredId(input.userId, "user ID");
  const environmentId = requiredId(input.environmentId, "environment ID");

  if (
    !Number.isSafeInteger(input.retentionDays) ||
    input.retentionDays < 30 ||
    input.retentionDays > 365
  ) {
    throw new AuthenticationAnalyticsError(
      "Analytics retention must be between 30 and 365 days.",
      "INVALID_INPUT",
    );
  }

  const environment = await requireAnalyticsAccess({
    userId,
    environmentId,
    permission: "analytics.manage",
  });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.environment.update({
      where: { id: environment.id },
      data: { analyticsRetentionDays: input.retentionDays },
      select: { id: true, analyticsRetentionDays: true },
    });

    await tx.auditLog.create({
      data: {
        environmentId,
        actorPlatformUserId: userId,
        action: "analytics.retention.updated",
        resourceType: "environment",
        resourceId: environmentId,
        metadata: {
          previousDays: environment.analyticsRetentionDays,
          retentionDays: input.retentionDays,
        },
      },
    });

    return updated;
  });
}
