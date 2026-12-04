import "dotenv/config";
import { prisma } from "../src/client";

async function main() {
  console.log("Testing Neon PostgreSQL connection...");
  console.log("DATABASE_URL configured:", Boolean(process.env.DATABASE_URL));

  const result = await prisma.$queryRaw<Array<{ ok: number }>>`
    SELECT 1 AS ok
  `;

  console.log("Database connection successful!");
  console.log("Query result:", result);
}

main()
  .catch((error: unknown) => {
    console.error("\n--- DATABASE ERROR DETAILS ---");

    if (error instanceof Error) {
      const e = error as Error & {
        code?: string;
        meta?: unknown;
        clientVersion?: string;
        cause?: unknown;
      };

      console.error("Name:", e.name);
      console.error("Code:", e.code ?? "Not provided");
      console.error("Message:", e.message);
      console.error("Metadata:", e.meta ?? "None");
      console.error("Client version:", e.clientVersion ?? "Unknown");

      if (e.cause instanceof Error) {
        console.error("Cause name:", e.cause.name);
        console.error("Cause message:", e.cause.message);
      } else if (e.cause) {
        console.error("Cause:", e.cause);
      }
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
