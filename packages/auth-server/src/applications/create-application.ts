
import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";

const DEFAULT_ENVIRONMENTS = [
  { name: "Development", type: "DEVELOPMENT" },
  { name: "Staging", type: "STAGING" },
  { name: "Production", type: "PRODUCTION" },
] as const;


export class CreateApplicationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "WORKSPACE_NOT_FOUND"
      | "FORBIDDEN"
      | "SLUG_CONFLICT",
  ) {
    super(message);
    this.name = "CreateApplicationError";
  }
}

function createBaseSlug(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}

const SIGN_IN_METHODS = ["password", "email_otp", "magic_link", "google", "github"] as const;
const APPLICATION_TYPES = ["CONSUMER", "B2B"] as const;
const FRAMEWORKS = ["NEXTJS", "REACT", "NODE", "OTHER"] as const;

export async function createApplication(input: {
  userId: string;
  workspaceId: string;
  name: string;
  applicationType?: (typeof APPLICATION_TYPES)[number];
  signInMethods?: string[];
  organizationsEnabled?: boolean;
  framework?: (typeof FRAMEWORKS)[number];
}) {
  const userId = input.userId?.trim();
  const workspaceId = input.workspaceId?.trim();
  const name = input.name?.trim();
  const applicationType = input.applicationType ?? "CONSUMER";
  const signInMethods = input.signInMethods ?? [...SIGN_IN_METHODS];
  const organizationsEnabled = input.organizationsEnabled ?? false;
  const framework = input.framework ?? "OTHER";

  if (
    !APPLICATION_TYPES.includes(applicationType) ||
    !FRAMEWORKS.includes(framework) ||
    typeof organizationsEnabled !== "boolean" ||
    !Array.isArray(signInMethods) ||
    signInMethods.length === 0 ||
    signInMethods.some(
      (method) =>
        typeof method !== "string" ||
        !SIGN_IN_METHODS.includes(method as (typeof SIGN_IN_METHODS)[number]),
    ) ||
    new Set(signInMethods).size !== signInMethods.length
  ) {
    throw new CreateApplicationError(
      "Invalid application onboarding settings.",
      "INVALID_INPUT",
    );
  }


  if (
    !userId ||
    !workspaceId ||
    !name ||
    name.length < 2 ||
    name.length > 80
  ) {
    throw new CreateApplicationError(
      "Provide a valid workspace and an application name between 2 and 80 characters.",
      "INVALID_INPUT",
    );
  }

  const baseSlug = createBaseSlug(name);

  if (!baseSlug) {
    throw new CreateApplicationError(
      "The application name must contain letters or numbers.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    const membership = await tx.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
      select: {
        role: true,
      },
    });

    if (!membership) {
      throw new CreateApplicationError(
        "Workspace not found or access denied.",
        "WORKSPACE_NOT_FOUND",
      );
    }

    if (!hasWorkspacePermission(membership.role, "applications.create")) {
      throw new CreateApplicationError(
        "Your workspace role cannot create applications.",
        "FORBIDDEN",
      );
    }

    let slug = baseSlug;
    let suffix = 2;

    while (
      await tx.application.findUnique({
        where: {
          workspaceId_slug: {
            workspaceId,
            slug,
          },
        },
        select: { id: true },
      })
    ) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;

      if (suffix > 1000) {
        throw new CreateApplicationError(
          "Unable to generate a unique application slug.",
          "SLUG_CONFLICT",
        );
      }
    }

    const application = await tx.application.create({
      data: {
        workspaceId,
        name,
        slug,
        applicationType,
        signInMethods,
        organizationsEnabled,
        framework,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        workspaceId: true,
        createdAt: true,
      },
    });

    await tx.environment.createMany({
      data: DEFAULT_ENVIRONMENTS.map((environment) => ({
        applicationId: application.id,
        name: environment.name,
        type: environment.type,
      })),
    });

    const environments = await tx.environment.findMany({
      where: {
        applicationId: application.id,
      },
      select: {
        id: true,
        name: true,
        type: true,
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    return {
      ...application,
      environments,
    };
  });
}
