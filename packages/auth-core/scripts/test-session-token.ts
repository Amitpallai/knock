import assert from "node:assert/strict";
import {
  generateSessionToken,
  hashSessionToken,
} from "../src/sessions/token";

async function main() {
  console.log("1. Testing token generation...");

  const first = generateSessionToken();

  assert.ok(first.token.length > 0);
  assert.equal(typeof first.tokenHash, "string");
  console.log("PASS: Secure session token generated.");

  console.log("2. Testing token length...");

  // 32 random bytes encoded as unpadded Base64URL = 43 characters.
  assert.equal(first.token.length, 43);
  console.log("PASS: Token contains 256 bits of randomness.");

  console.log("3. Testing SHA-256 hashing...");

  assert.equal(first.tokenHash, hashSessionToken(first.token));
  assert.equal(first.tokenHash.length, 64);
  console.log("PASS: SHA-256 hash generated correctly.");

  console.log("4. Testing unique tokens...");

  const second = generateSessionToken();

  assert.notEqual(first.token, second.token);
  assert.notEqual(first.tokenHash, second.tokenHash);
  console.log("PASS: Tokens are unique.");

  console.log("5. Testing deterministic hashing...");

  assert.equal(
    hashSessionToken(first.token),
    hashSessionToken(first.token),
  );
  console.log("PASS: Same token produces the same hash.");

  console.log("6. Testing invalid token...");

  assert.throws(() => hashSessionToken(""));
  console.log("PASS: Empty token rejected.");

  console.log("\nAll session-token tests passed!");
}

main().catch((error) => {
  console.error("Session-token tests failed:", error);
  process.exitCode = 1;
});