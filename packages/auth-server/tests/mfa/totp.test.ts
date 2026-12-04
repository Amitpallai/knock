import { afterEach, describe, expect, it } from "vitest";
import {
  buildTotpUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotp,
  generateTotpSecret,
  verifyTotp,
} from "../../src/mfa/totp";

const originalKey = process.env.Knock_MFA_ENCRYPTION_KEY;

afterEach(() => {
  if (originalKey === undefined) {
    delete process.env.Knock_MFA_ENCRYPTION_KEY;
  } else {
    process.env.Knock_MFA_ENCRYPTION_KEY = originalKey;
  }
});

describe("TOTP (RFC 6238)", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

  it.each([
    [59_000, "287082"],
    [1_111_111_109_000, "081804"],
    [1_111_111_111_000, "050471"],
    [1_234_567_890_000, "005924"],
    [2_000_000_000_000, "279037"],
    [20_000_000_000_000, "353130"],
  ])("matches the RFC vector at %i ms", (timestamp, expected) => {
    expect(generateTotp(secret, timestamp)).toBe(expected);
  });

  it("verifies the current time step", () => {
    const timestamp = 1_700_000_000_000;
    const code = generateTotp(secret, timestamp);

    expect(verifyTotp(secret, code, timestamp, 0)).not.toBeNull();
  });

  it("accepts a code within the configured adjacent time window", () => {
    const timestamp = 1_700_000_000_000;
    const previousCode = generateTotp(secret, timestamp - 30_000);

    expect(verifyTotp(secret, previousCode, timestamp, 1)).not.toBeNull();
    expect(verifyTotp(secret, previousCode, timestamp, 0)).toBeNull();
  });

  it("rejects malformed and incorrect codes", () => {
    expect(verifyTotp(secret, "12345", 1_700_000_000_000)).toBeNull();
    expect(verifyTotp(secret, "abcdef", 1_700_000_000_000)).toBeNull();
    expect(verifyTotp(secret, "000000", 1_700_000_000_000)).toBeNull();
  });

  it("generates a valid 160-bit Base32 secret", () => {
    const generated = generateTotpSecret();

    expect(generated).toMatch(/^[A-Z2-7]+$/u);
    expect(generated).toHaveLength(32);
    expect(generateTotp(generated, 1_700_000_000_000)).toMatch(/^\d{6}$/u);
  });

  it("builds an authenticator-compatible provisioning URI", () => {
    const uri = buildTotpUri(secret, "user@example.com");
    const parsed = new URL(uri);

    expect(parsed.protocol).toBe("otpauth:");
    expect(parsed.hostname).toBe("totp");
    expect(parsed.searchParams.get("secret")).toBe(secret);
    expect(parsed.searchParams.get("issuer")).toBe("Knock");
    expect(parsed.searchParams.get("algorithm")).toBe("SHA1");
    expect(parsed.searchParams.get("digits")).toBe("6");
    expect(parsed.searchParams.get("period")).toBe("30");
  });
});

describe("MFA secret encryption", () => {
  it("encrypts and decrypts a secret using AES-256-GCM", () => {
    process.env.Knock_MFA_ENCRYPTION_KEY =
      Buffer.alloc(32, 7).toString("base64");

    const secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret);

    expect(encrypted).toMatch(/^v1\./u);
    expect(encrypted).not.toContain(secret);
    expect(decryptTotpSecret(encrypted)).toBe(secret);
  });

  it("uses a fresh IV for each encryption", () => {
    process.env.Knock_MFA_ENCRYPTION_KEY =
      Buffer.alloc(32, 7).toString("base64");

    const first = encryptTotpSecret("test-secret");
    const second = encryptTotpSecret("test-secret");

    expect(first).not.toBe(second);
    expect(decryptTotpSecret(first)).toBe("test-secret");
    expect(decryptTotpSecret(second)).toBe("test-secret");
  });

  it("rejects a missing encryption key", () => {
    delete process.env.Knock_MFA_ENCRYPTION_KEY;

    expect(() => encryptTotpSecret("test-secret")).toThrow(
      "MFA encryption is not configured.",
    );
  });

  it("rejects an invalid encryption key", () => {
    process.env.Knock_MFA_ENCRYPTION_KEY = "invalid";

    expect(() => encryptTotpSecret("test-secret")).toThrow(
      "MFA encryption configuration is invalid.",
    );
  });

  it("rejects modified ciphertext", () => {
    process.env.Knock_MFA_ENCRYPTION_KEY =
      Buffer.alloc(32, 7).toString("base64");

    const encrypted = encryptTotpSecret("test-secret");
    const parts = encrypted.split(".");
    parts[3] = `${parts[3]}x`;

    expect(() => decryptTotpSecret(parts.join("."))).toThrow(
      "Unable to decrypt the MFA secret.",
    );
  });
});
