import { prisma } from "database";

export class WorkspaceCreationError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "SLUG_CONFLICT",
  ) {
    super(message);
    this.name = "WorkspaceCreationError";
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

export async function createWorkspace(input: {
  userId: string;
  name: string;
}) {
  const userId = input.userId?.trim();
  const name = input.name?.trim();

  if (
    !userId ||
    userId.length > 128 ||
    !name ||
    name.length < 2 ||
    name.length > 80
  ) {
    throw new WorkspaceCreationError(
      "Provide a workspace name between 2 and 80 characters.",
      "INVALID_INPUT",
    );
  }

  const baseSlug = createBaseSlug(name);

  if (!baseSlug) {
    throw new WorkspaceCreationError(
      "The workspace name must contain letters or numbers.",
      "INVALID_INPUT",
    );
  }

  return prisma.$transaction(async (tx) => {
    let slug = baseSlug;
    let suffix = 2;

    while (
      await tx.workspace.findUnique({
        where: { slug },
        select: { id: true },
      })
    ) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;

      if (suffix > 1000) {
        throw new WorkspaceCreationError(
          "Unable to generate a unique workspace slug.",
          "SLUG_CONFLICT",
        );
      }
    }

    const workspace = await tx.workspace.create({
      data: {
        name,
        slug,
      },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
      },
    });

    await tx.workspaceMember.create({
      data: {
        workspaceId: workspace.id,
        userId,
        role: "OWNER",
      },
    });

    return {
      ...workspace,
      role: "OWNER" as const,
    };
  });
}
