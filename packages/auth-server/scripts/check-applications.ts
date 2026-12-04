import { prisma } from "database";

async function main() {
  const applications = await prisma.application.findMany({
    select: {
      id: true,
      name: true,
      environments: {
        select: {
          id: true,
          name: true,
          type: true,
        },
      },
    },
  });

  console.log("Existing applications and environments:");
  console.log(JSON.stringify(applications, null, 2));
}

main()
  .catch((error) => {
    console.error("Inspection failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
