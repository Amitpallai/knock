import { randomUUID } from "node:crypto";
import {
  consumeRateLimit,
  closeRedisConnection,
} from "../src/redis";

async function main() {
  const identifier = `integration-test-${randomUUID()}`;

  console.log("1. Testing Redis rate limiter...");

  try {
    const first = await consumeRateLimit({
      namespace: "integration-test",
      identifier,
      limit: 2,
      windowSeconds: 30,
    });

    if (!first.allowed || first.remaining !== 1) {
      throw new Error("First request did not pass correctly.");
    }

    console.log("PASS: First request allowed.");

    const second = await consumeRateLimit({
      namespace: "integration-test",
      identifier,
      limit: 2,
      windowSeconds: 30,
    });

    if (!second.allowed || second.remaining !== 0) {
      throw new Error("Second request did not pass correctly.");
    }

    console.log("PASS: Second request allowed.");

    const third = await consumeRateLimit({
      namespace: "integration-test",
      identifier,
      limit: 2,
      windowSeconds: 30,
    });

    if (third.allowed || third.remaining !== 0) {
      throw new Error("Third request was not blocked.");
    }

    if (third.retryAfterSeconds < 1) {
      throw new Error("Retry-after value is invalid.");
    }

    console.log("PASS: Third request blocked.");
    console.log("PASS: Remaining count is zero.");
    console.log("PASS: Retry-after value is valid.");

    console.log("\nAll Redis rate-limit tests passed!");
  } finally {
    await closeRedisConnection();
  }
}

main().catch((error: unknown) => {
  console.error("Rate-limit integration test failed:", error);
  process.exitCode = 1;
});
