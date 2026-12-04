import { hashPassword } from "@knock/auth-core";
import { prisma } from "database";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required bootstrap input: ${name}`);
  }

  return value;
}

function slugify(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  if (!slug) {
    throw new Error("Could not create a valid workspace slug.");
  }

  return slug;
}

async function main() {
  const email = requiredEnv("Knock_BOOTSTRAP_EMAIL");
  const name = requiredEnv("Knock_BOOTSTRAP_NAME");
  const workspaceName = requiredEnv("Knock_BOOTSTRAP_WORKSPACE");
  const applicationName = requiredEnv("Knock_BOOTSTRAP_APPLICATION");
  const password = process.env.Knock_BOOTSTRAP_PASSWORD;

  if (!password || Buffer.byteLength(password, "utf8") > 1024) {
    throw new Error("Password is missing or exceeds the supported size.");
  }

  if ([email, name, workspaceName, applicationName].some((value) => !value)) {
    throw new Error("Bootstrap inputs cannot be empty.");
  }

  const normalizedEmail = email.toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error("Please provide a valid owner email address.");
  }

  if ([...password].length < 12) {
    throw new Error("Owner password must contain at least 12 characters.");
  }

  const workspaceSlug = slugify(workspaceName);
  const applicationSlug = slugify(applicationName);

  console.log("Checking Knock platform initialization...");

  const existingSetup = await prisma.platformSetup.findUnique({
    where: { id: "singleton" },
    select: { id: true },
  });

  if (existingSetup) {
    throw new Error("Knock has already been initialized.");
  }

  const existingUsers = await prisma.platformUser.count();

  if (existingUsers > 0) {
    throw new Error(
      "Platform users already exist without a setup record. Manual review is required.",
    );
  }

  console.log("Hashing owner password with Argon2id...");

  const passwordHash = await hashPassword(password);

  console.log("Creating initial platform records...");

  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.platformUser.create({
      data: {
        email,
        normalizedEmail,
        name,
        passwordCredential: {
          create: {
            passwordHash,
          },
        },
      },
      select: {
        id: true,
        email: true,
        name: true,
      },
    });

    const workspace = await tx.workspace.create({
      data: {
        name: workspaceName,
        slug: workspaceSlug,
      },
      select: {
        id: true,
        name: true,
        slug: true,
      },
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
      },
      select: {
        id: true,
        name: true,
        slug: true,
      },
    });

    const development = await tx.environment.create({
      data: {
        applicationId: application.id,
        name: "Development",
        type: "DEVELOPMENT",
      },
    });

    const staging = await tx.environment.create({
      data: {
        applicationId: application.id,
        name: "Staging",
        type: "STAGING",
      },
    });

    const production = await tx.environment.create({
      data: {
        applicationId: application.id,
        name: "Production",
        type: "PRODUCTION",
      },
    });

    await tx.domain.createMany({
      data: [
        {
          environmentId: development.id,
          hostname: "localhost",
        },
        {
          environmentId: development.id,
          hostname: "127.0.0.1",
        },
      ],
    });

    await tx.platformSetup.create({
      data: {
        id: "singleton",
        ownerUserId: user.id,
      },
    });

    return {
      user,
      workspace,
      application,
      environments: [development, staging, production],
    };
  });

  console.log("\nKnock platform initialized successfully.");
  console.log("---------------------------------------------");
  console.log(`Owner: ${result.user.email}`);
  console.log(`Owner ID: ${result.user.id}`);
  console.log(`Workspace: ${result.workspace.name}`);
  console.log(`Workspace slug: ${result.workspace.slug}`);
  console.log(`Application: ${result.application.name}`);
  console.log(`Application slug: ${result.application.slug}`);

  for (const environment of result.environments) {
    console.log(`Environment: ${environment.name} (${environment.type})`);
  }

  console.log("Development domains: localhost, 127.0.0.1");
  console.log("---------------------------------------------");
}

main()
  .catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : "Unknown bootstrap error.";

    console.error(`Bootstrap failed: ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
