import { prisma } from "database";

async function main() {
  console.log("Checking registered localhost domains...");

  const domains = await prisma.domain.findMany({
    where: {
      hostname: {
        in: ["localhost", "127.0.0.1"],
      },
    },
    select: {
      hostname: true,
      isVerified: true,
      environment: {
        select: {
          id: true,
          type: true,
        },
      },
    },
  });

  console.log(JSON.stringify(domains, null, 2));
}

main()
  .catch((error) => {
    console.error("Domain inspection failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
