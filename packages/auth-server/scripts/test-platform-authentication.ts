import { prisma } from "database";
import {
  signInPlatform,
  PlatformAuthenticationError,
} from "../src/platform/sign-in";
import { validatePlatformSession } from "../src/platform/validate-platform-session";
import { revokePlatformSession } from "../src/platform/revoke-platform-session";

async function main() {
  const email = process.env.Knock_TEST_EMAIL;
  const password = process.env.Knock_TEST_PASSWORD;

  if (!email || !password) {
    throw new Error("Test credentials are missing.");
  }

  let token: string | undefined;

  try {
    console.log("1. Testing platform owner sign-in...");

    const result = await signInPlatform({ email, password });
    token = result.session.token;

    console.log("PASS: Owner authentication successful.");
    console.log(`Owner: ${result.user.email}`);

    console.log("\n2. Testing platform session validation...");

    const validated = await validatePlatformSession(token);

    if (!validated || validated.userId !== result.user.id) {
      throw new Error("Platform session validation failed.");
    }

    console.log("PASS: Platform session validated.");

    console.log("\n3. Testing platform session revocation...");

    const revoked = await revokePlatformSession(token);

    if (!revoked) {
      throw new Error("Platform session revocation failed.");
    }

    console.log("PASS: Platform session revoked.");

    console.log("\n4. Testing revoked session rejection...");

    const rejected = await validatePlatformSession(token);

    if (rejected !== null) {
      throw new Error("Revoked session was still accepted.");
    }

    console.log("PASS: Revoked session rejected.");
    console.log("\nAll platform authentication tests passed.");
  } finally {
    if (token) {
      await revokePlatformSession(token);
    }
  }
}

main()
  .catch((error: unknown) => {
    if (error instanceof PlatformAuthenticationError) {
      console.error("Authentication failed: Invalid email or password.");
    } else if (error instanceof Error && error.message === "RATE_LIMITED") {
      console.error("Authentication test rate-limited. Wait before retrying.");
    } else {
      console.error(
        "Platform authentication test failed:",
        error instanceof Error ? error.message : "Unknown error.",
      );
    }

    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
