import { prisma } from "database";
import { hashPassword } from "@knock/auth-core";

async function main() {
  const email = process.env.Knock_RESET_EMAIL?.trim().toLowerCase();
  const password = process.env.Knock_RESET_PASSWORD;

  if (!email || !password) {
    throw new Error("Reset credentials are missing.");
  }

  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 1024) {
    throw new Error("Password must contain at least 12 characters and no more than 1024 UTF-8 bytes.");
  }

  const user = await prisma.platformUser.findUnique({
    where: { normalizedEmail: email },
    select: { id: true, email: true },
  });

  if (!user) {
    throw new Error("Platform owner account was not found.");
  }

  console.log("Generating new Argon2id password hash...");

  const passwordHash = await hashPassword(password);

  await prisma.$transaction(async (tx) => {
    await tx.platformPasswordCredential.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        passwordHash,
      },
      update: {
        passwordHash,
        changedAt: new Date(),
      },
    });

    await tx.platformSession.updateMany({
      where: {
        userId: user.id,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  });

  console.log("OWNER PASSWORD RESET SUCCESSFUL.");
  console.log(`Account: ${user.email}`);
  console.log("Existing platform sessions have been revoked.");
}

main()
  .catch((error: unknown) => {
    console.error(
      "Password reset failed:",
      error instanceof Error ? error.message : "Unknown error.",
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
