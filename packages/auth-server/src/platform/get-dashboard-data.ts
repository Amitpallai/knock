import { prisma } from "database";

export async function getPlatformDashboardData(userId: string) {
  if (!userId || typeof userId !== "string") {
    throw new Error("A valid platform user ID is required.");
  }

  // Only retrieve workspaces where this platform user is a member.
  const memberships = await prisma.workspaceMember.findMany({
    where: {
      userId,
    },
    select: {
      role: true,
      workspace: {
        select: {
          id: true,
          name: true,
          slug: true,
          deletionScheduledAt: true,
          applications: {
            select: {
              id: true,
              name: true,
              slug: true,
              environments: {
                select: {
                  id: true,
                  name: true,
                  type: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: {
      createdAt: "asc",
    },
  });

  const workspaces = memberships.map((membership) => ({
    ...membership.workspace,
    role: membership.role,
  }));

  const environmentIds = workspaces.flatMap((workspace) =>
    workspace.applications.flatMap((application) =>
      application.environments.map((environment) => environment.id),
    ),
  );

  const applicationCount = workspaces.reduce(
    (total, workspace) => total + workspace.applications.length,
    0,
  );

  if (environmentIds.length === 0) {
    return {
      workspaces,
      totals: {
        workspaces: workspaces.length,
        applications: applicationCount,
        environments: 0,
        users: 0,
        activeSessions: 0,
      },
    };
  }

  const now = new Date();

  const [userCount, activeSessionCount] = await Promise.all([
    prisma.authUser.count({
      where: {
        environmentId: {
          in: environmentIds,
        },
        disabledAt: null,
      },
    }),

    prisma.authSession.count({
      where: {
        environmentId: {
          in: environmentIds,
        },
        revokedAt: null,
        expiresAt: {
          gt: now,
        },
      },
    }),
  ]);

  return {
    workspaces,
    totals: {
      workspaces: workspaces.length,
      applications: applicationCount,
      environments: environmentIds.length,
      users: userCount,
      activeSessions: activeSessionCount,
    },
  };
}


export async function getPlatformWorkspaceOptions(userId: string) {
  if (!userId || typeof userId !== "string") {
    throw new Error("A valid platform user ID is required.");
  }

  const memberships = await prisma.workspaceMember.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: {
      role: true,
      workspace: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  });

  return memberships.map((membership) => ({
    ...membership.workspace,
    role: membership.role,
  }));
}