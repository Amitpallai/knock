import { NextRequest, NextResponse } from "next/server";
import { prisma } from "database";
import { hasWorkspacePermission } from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import { platformJsonError } from "@/lib/platform-api";

type Context = { params: Promise<{ environmentId: string }> };

const noStore = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

async function canReadSecurityEvents(userId: string, environmentId: string) {
  const environment = await prisma.environment.findFirst({
    where: {
      id: environmentId,
      application: {
        workspace: {
          members: { some: { userId } },
        },
      },
    },
    select: {
      application: {
        select: {
          workspace: {
            select: {
              members: {
                where: { userId },
                take: 1,
                select: { role: true },
              },
            },
          },
        },
      },
    },
  });
  const role = environment?.application.workspace.members[0]?.role;
  return Boolean(role && hasWorkspacePermission(role, "security.manage"));
}

export async function GET(request: NextRequest, context: Context) {
  const user = await getPlatformUser();
  if (!user) {
    return platformJsonError("Authentication required.", 401);
  }

  const { environmentId } = await context.params;
  if (!(await canReadSecurityEvents(user.id, environmentId))) {
    return platformJsonError(
      "Your workspace role cannot view security events.",
      403,
    );
  }

  const period = request.nextUrl.searchParams.get("period") ?? "7d";
  const periods: Record<string, number> = {
    "1d": 1,
    "7d": 7,
    "30d": 30,
  };
  const days = periods[period];
  if (days === undefined) {
    return platformJsonError("Period must be 1d, 7d, or 30d.", 400);
  }

  try {
    const events = await prisma.authLoginEvent.findMany({
      where: {
        environmentId,
        createdAt: { gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        userId: true,
        ipAddress: true,
        userAgent: true,
        outcome: true,
        riskScore: true,
        suspicious: true,
        impossibleTravel: true,
        trustedDevice: true,
        createdAt: true,
      },
    });
    return NextResponse.json(
      { events, period, limit: 100 },
      { headers: noStore },
    );
  } catch (error) {
    console.error(
      "[Knock security events] Unable to query login events.",
      error,
    );
    return platformJsonError("Unable to load security events.", 500);
  }
}
