import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  decryptSsoSecret,
  encryptSsoSecret,
} from "../../src/organizations/sso-encryption";

const originalKey = process.env.Knock_SSO_ENCRYPTION_KEY;

afterEach(() => {
  if (originalKey === undefined) {
    delete process.env.Knock_SSO_ENCRYPTION_KEY;
  } else {
    process.env.Knock_SSO_ENCRYPTION_KEY = originalKey;
  }
});

describe("SSO secret encryption", () => {
  it("round-trips secrets without storing their plaintext", () => {
    process.env.Knock_SSO_ENCRYPTION_KEY =
      randomBytes(32).toString("base64");
    const secret = "provider-client-secret";

    const encrypted = encryptSsoSecret(secret);

    expect(encrypted).not.toContain(secret);
    expect(decryptSsoSecret(encrypted)).toBe(secret);
  });

  it("rejects tampered ciphertext", () => {
    process.env.Knock_SSO_ENCRYPTION_KEY =
      randomBytes(32).toString("base64");
    const encrypted = encryptSsoSecret("provider-client-secret");
    const [version, iv, tag, ciphertext] = encrypted.split(".");

    expect(() =>
      decryptSsoSecret(`${version}.${iv}.${tag}.${ciphertext}x`),
    ).toThrow("Unable to decrypt the stored SSO secret.");
  });

  it("rejects non-canonical or incorrectly sized keys", () => {
    process.env.Knock_SSO_ENCRYPTION_KEY =
      randomBytes(16).toString("base64");

    expect(() => encryptSsoSecret("secret")).toThrow(
      "Knock_SSO_ENCRYPTION_KEY must be base64 for exactly 32 bytes.",
    );
  });
});
