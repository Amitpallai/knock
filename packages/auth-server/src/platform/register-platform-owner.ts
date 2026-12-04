import { hashPassword } from "@knock/auth-core";
import { prisma } from "database";
import { consumeRateLimit } from "../redis/rate-limit";

const ENVIRONMENTS = [
  { name: "Development", type: "DEVELOPMENT" },
  { name: "Staging", type: "STAGING" },
  { name: "Production", type: "PRODUCTION" },
] as const;

export class PlatformOwnerRegistrationError extends Error {
  constructor(
    message: string,
    public readonly code: "INVALID_INPUT" | "SIGN_UP_CLOSED" | "RATE_LIMITED",
  ) {
    super(message);
    this.name = "PlatformOwnerRegistrationError";
  }
}

function createSlug(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export async function registerPlatformOwner(input: {
  email: string;
  name: string;
  password: string;
  workspaceName: string;
  applicationName: string;
}) {
  const email = input.email?.trim();
  const normalizedEmail = email?.toLowerCase();
  const name = input.name?.trim();
  const password = input.password;
  const workspaceName = input.workspaceName?.trim();
  const applicationName = input.applicationName?.trim();

  if (
    !email ||
    email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !name ||
    name.length < 2 ||
    name.length > 100 ||
    typeof password !== "string" ||
    [...password].length < 12 ||
    Buffer.byteLength(password, "utf8") > 1024 ||
    !workspaceName ||
    workspaceName.length < 2 ||
    workspaceName.length > 80 ||
    !applicationName ||
    applicationName.length < 2 ||
    applicationName.length > 80
  ) {
    throw new PlatformOwnerRegistrationError(
      "Provide a valid name, email, password, workspace, and application.",
      "INVALID_INPUT",
    );
  }

  const workspaceBaseSlug = createSlug(workspaceName);
  const applicationSlug = createSlug(applicationName);

  if (!workspaceBaseSlug || !applicationSlug) {
    throw new PlatformOwnerRegistrationError(
      "Workspace and application names must contain letters or numbers.",
      "INVALID_INPUT",
    );
  }

  const existingSetup = await prisma.platformSetup.findUnique({
    where: { id: "singleton" },
    select: { id: true },
  });
  const existingUsers = await prisma.platformUser.count();

  if (existingSetup || existingUsers > 0) {
    throw new PlatformOwnerRegistrationError(
      "Platform owner sign-up is closed.",
      "SIGN_UP_CLOSED",
    );
  }

  const rateLimit = await consumeRateLimit({
    namespace: "platform-owner-sign-up:email",
    identifier: normalizedEmail,
    limit: 3,
    windowSeconds: 900,
  });

  if (!rateLimit.allowed) {
    throw new PlatformOwnerRegistrationError(
      "Too many sign-up attempts. Please try again later.",
      "RATE_LIMITED",
    );
  }

  const passwordHash = await hashPassword(password);

  try {
    return await prisma.$transaction(async (tx) => {
      const setup = await tx.platformSetup.findUnique({
        where: { id: "singleton" },
        select: { id: true },
      });
      const existingUsers = await tx.platformUser.count();

      if (setup || existingUsers > 0) {
        throw new PlatformOwnerRegistrationError(
          "Platform owner sign-up is closed.",
          "SIGN_UP_CLOSED",
        );
      }

      const user = await tx.platformUser.create({
        data: {
          email,
          normalizedEmail,
          name,
          emailVerifiedAt: new Date(),
          passwordCredential: {
            create: { passwordHash },
          },
        },
        select: { id: true, email: true, name: true },
      });

      let workspaceSlug = workspaceBaseSlug;
      let suffix = 2;

      while (
        await tx.workspace.findUnique({
          where: { slug: workspaceSlug },
          select: { id: true },
        })
      ) {
        workspaceSlug = `${workspaceBaseSlug}-${suffix}`;
        suffix += 1;
        if (suffix > 1000) {
          throw new Error("Unable to create a unique workspace slug.");
        }
      }

      const workspace = await tx.workspace.create({
        data: {
          name: workspaceName,
          slug: workspaceSlug,
        },
        select: { id: true, name: true, slug: true },
      });

      await tx.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          userId: user.id,
          role: "OWNER",
        },
      });

      const application = await tx.application.create({
        data: {
          workspaceId: workspace.id,
          name: applicationName,
          slug: applicationSlug,
          framework: "OTHER",
        },
        select: { id: true, name: true, slug: true },
      });

      await tx.environment.createMany({
        data: ENVIRONMENTS.map((environment) => ({
          applicationId: application.id,
          ...environment,
        })),
      });

      const development = await tx.environment.findFirstOrThrow({
        where: {
          applicationId: application.id,
          type: "DEVELOPMENT",
        },
        select: { id: true },
      });

      await tx.domain.createMany({
        data: ["localhost", "127.0.0.1"].map((hostname) => ({
          environmentId: development.id,
          hostname,
        })),
      });

      await tx.platformSetup.create({
        data: {
          id: "singleton",
          ownerUserId: user.id,
        },
      });

      return { user, workspace, application };
    });
  } catch (error) {
    if (error instanceof PlatformOwnerRegistrationError) {
      throw error;
    }

    if (isUniqueConstraintError(error)) {
      throw new PlatformOwnerRegistrationError(
        "Platform owner sign-up is closed or this account already exists.",
        "SIGN_UP_CLOSED",
      );
    }

    throw error;
  }
}
