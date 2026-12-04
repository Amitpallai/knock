import { prisma } from "database";

export class GetApplicationError extends Error {
  constructor(
    message: string,
    public readonly code: "NOT_FOUND" | "INVALID_INPUT",
  ) {
    super(message);
    this.name = "GetApplicationError";
  }
}

export async function getApplicationDetails(input: {
  userId: string;
  applicationId: string;
}) {
  const userId = input.userId?.trim();
  const applicationId = input.applicationId?.trim();

  if (!userId || !applicationId) {
    throw new GetApplicationError(
      "A valid user and application ID are required.",
      "INVALID_INPUT",
    );
  }

  const application = await prisma.application.findFirst({
    where: {
      id: applicationId,
      workspace: {
        members: {
          some: {
            userId,
          },
        },
      },
    },
    select: {
      id: true,
      name: true,
      slug: true,
      framework: true,
      createdAt: true,
      updatedAt: true,
      workspace: {
        select: {
          id: true,
          name: true,
          slug: true,
          members: {
            where: {
              userId,
            },
            select: {
              role: true,
            },
            take: 1,
          },
        },
      },
      environments: {
        select: {
          id: true,
          name: true,
          type: true,
          createdAt: true,
          domains: {
            select: {
              id: true,
              hostname: true,
              isVerified: true,
              verifiedAt: true,
              createdAt: true,
            },
            orderBy: {
              createdAt: "desc",
            },
          },
          apiKeys: {
            select: {
              id: true,
              name: true,
              prefix: true,
              lastUsedAt: true,
              expiresAt: true,
              revokedAt: true,
              createdAt: true,
            },
            orderBy: {
              createdAt: "desc",
            },
          },
        },
        orderBy: {
          createdAt: "asc",
        },
      },
    },
  });

  if (!application) {
    throw new GetApplicationError(
      "Application not found.",
      "NOT_FOUND",
    );
  }

  const { members, ...workspace } = application.workspace;

  return {
    ...application,
    workspace,
    currentUserRole: members[0]?.role ?? null,
  };
}
