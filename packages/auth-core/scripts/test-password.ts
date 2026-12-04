import assert from "node:assert/strict";
import {
  hashPassword,
  verifyPassword,
} from "../src/index";

async function main() {
  const password = "Knock_Test@2026";

  console.log("1. Testing password hashing...");
  const hash = await hashPassword(password);

  assert.ok(hash.startsWith("$argon2id$"));
  console.log("PASS: Argon2id hash generated.");

  console.log("2. Testing correct password...");
  assert.equal(await verifyPassword(password, hash), true);
  console.log("PASS: Correct password accepted.");

  console.log("3. Testing incorrect password...");
  assert.equal(await verifyPassword("WrongPassword@123", hash), false);
  console.log("PASS: Incorrect password rejected.");

  console.log("4. Testing unique salts...");
  const secondHash = await hashPassword(password);
  assert.notEqual(hash, secondHash);
  console.log("PASS: Same password produces different hashes.");

  console.log("5. Testing empty password...");
  await assert.rejects(() => hashPassword(""));
  console.log("PASS: Empty password rejected.");

  console.log("6. Testing oversized password...");
  await assert.rejects(() => hashPassword("a".repeat(1025)));
  console.log("PASS: Oversized password rejected.");

  console.log("7. Testing malformed hash...");
  assert.equal(await verifyPassword(password, "invalid-hash"), false);
  console.log("PASS: Malformed hash handled safely.");

  console.log("\nAll password tests passed!");
}

main().catch((error) => {
  console.error("Password tests failed:", error);
  process.exitCode = 1;
});