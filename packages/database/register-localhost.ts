import { config } from "dotenv";
config({ path: ".env" });

const { prisma } = await import("database");

const environmentId = "cmwksn9u50001c0so9agjmupv";

try {
  const environment = await prisma.environment.findUnique({
    where: { id: environmentId },
    select: { id: true, type: true, name: true },
  });

  if (!environment || environment.type !== "DEVELOPMENT") {
    throw new Error("Development environment not found or incorrect type.");
  }

  const domain = await prisma.domain.upsert({
    where: {
      environmentId_hostname: {
        environmentId,
        hostname: "localhost",
      },
    },
    update: {},
    create: {
      environmentId,
      hostname: "localhost",
      isVerified: false,
    },
  });

  console.log("SUCCESS: localhost registered.");
  console.log("Environment:", environment.name);
  console.log("Domain:", domain.hostname);
} catch (error) {
  console.error("FAILED:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
