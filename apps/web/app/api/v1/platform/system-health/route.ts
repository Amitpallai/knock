import { NextResponse } from "next/server";
import {
  getWebhookDeliveryWorkerHealth,
  getPlatformDashboardData,
  getRedisClient,
} from "@knock/auth-server";
import { prisma } from "database";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getPlatformUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const [initialDatabaseStatus, cacheStatus] = await Promise.all([
    prisma.$queryRaw`SELECT 1`
      .then(() => "healthy" as const)
      .catch((error: unknown) => {
        console.error("[Knock health] Database check failed.", error);
        return "unavailable" as const;
      }),
    (async () => {
      try {
        const redis = getRedisClient();
        if (redis.status === "wait") await redis.connect();
        await redis.ping();
        return "healthy" as const;
      } catch (error) {
        console.error("[Knock health] Cache check failed.", error);
        return "unavailable" as const;
      }
    })(),
  ]);
  let databaseStatus = initialDatabaseStatus;
  let workerHealth = {
    running: false,
    leaseExpiresInMs: null as number | null,
  };
  try {
    workerHealth = await getWebhookDeliveryWorkerHealth();
  } catch (error) {
    console.error("[Knock health] Webhook worker check failed.", error);
  }

  let activity: Array<{
    id: string;
    name: string;
    applicationName: string;
    workspaceName: string;
    total: number;
    failures: number;
  }> = [];
  let retention = {
    expiredWebhookEvents: 0,
    overdueWorkspaceDeletions: 0,
  };
  if (databaseStatus === "healthy") {
    try {
      const retentionCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const [expiredWebhookEvents, overdueWorkspaceDeletions] =
        await prisma.$transaction([
          prisma.webhookEvent.count({
            where: { createdAt: { lt: retentionCutoff } },
          }),
          prisma.workspace.count({
            where: { deletionScheduledAt: { lte: new Date() } },
          }),
        ]);
      retention = { expiredWebhookEvents, overdueWorkspaceDeletions };

      const dashboard = await getPlatformDashboardData(user.id);
      const environments = dashboard.workspaces.flatMap((workspace) =>
        workspace.applications.flatMap((application) =>
          application.environments.map((environment) => ({
            id: environment.id,
            name: environment.name,
            applicationName: application.name,
            workspaceName: workspace.name,
          })),
        ),
      );
      const activityStart = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const groupedActivity = environments.length
        ? await prisma.authLoginEvent.groupBy({
            by: ["environmentId", "outcome"],
            where: {
              environmentId: {
                in: environments.map((environment) => environment.id),
              },
              createdAt: { gte: activityStart },
            },
            _count: { _all: true },
          })
        : [];
      activity = environments.map((environment) => {
        const records = groupedActivity.filter(
          (record) => record.environmentId === environment.id,
        );
        return {
          ...environment,
          total: records.reduce(
            (total, record) => total + record._count._all,
            0,
          ),
          failures: records
            .filter((record) => record.outcome.toLowerCase() !== "success")
            .reduce((total, record) => total + record._count._all, 0),
        };
      });
    } catch (error) {
      console.error(
        "[Knock health] Application activity query failed.",
        error,
      );
      databaseStatus = "unavailable";
    }
  }

  const healthy = databaseStatus === "healthy" && cacheStatus === "healthy";
  return NextResponse.json(
    {
      status: healthy ? "healthy" : "degraded",
      checkedAt: new Date().toISOString(),
      services: { database: databaseStatus, cache: cacheStatus },
      webhookWorker: workerHealth,
      retention,
      applicationActivity: activity,
    },
    {
      status: healthy ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
