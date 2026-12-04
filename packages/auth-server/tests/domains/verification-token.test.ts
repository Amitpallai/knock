import { describe, expect, it } from "vitest";
import {
  DOMAIN_VERIFICATION_TTL_MS,
  generateDomainVerificationToken,
  hashDomainVerificationToken,
  verifyDomainVerificationToken,
} from "../../src/domains/verification-token";

describe("domain verification tokens", () => {
  it("generates a cryptographically random token and hash", () => {
    const generated = generateDomainVerificationToken();

    expect(generated.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generated.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(generated.tokenHash).not.toBe(generated.token);
  });

  it("generates different tokens on separate calls", () => {
    const first = generateDomainVerificationToken();
    const second = generateDomainVerificationToken();

    expect(first.token).not.toBe(second.token);
    expect(first.tokenHash).not.toBe(second.tokenHash);
  });

  it("sets the expected expiration time", () => {
    const now = new Date("2026-11-18T12:00:00.000Z");
    const generated = generateDomainVerificationToken(now);

    expect(generated.expiresAt.getTime()).toBe(
      now.getTime() + DOMAIN_VERIFICATION_TTL_MS,
    );
  });

  it("rejects invalid creation dates", () => {
    expect(() =>
      generateDomainVerificationToken(new Date(Number.NaN)),
    ).toThrow("Invalid verification token creation time.");
  });

  it("generates a stable SHA-256 hash for a token", () => {
    const generated = generateDomainVerificationToken();

    expect(hashDomainVerificationToken(generated.token)).toBe(
      generated.tokenHash,
    );
  });

  it("rejects malformed tokens when hashing", () => {
    expect(() => hashDomainVerificationToken("invalid")).toThrow(
      "Invalid domain verification token.",
    );
  });

  it("verifies a matching token and hash", () => {
    const generated = generateDomainVerificationToken();

    expect(
      verifyDomainVerificationToken(
        generated.token,
        generated.tokenHash,
      ),
    ).toBe(true);
  });

  it("rejects a different token", () => {
    const generated = generateDomainVerificationToken();
    const another = generateDomainVerificationToken();

    expect(
      verifyDomainVerificationToken(
        another.token,
        generated.tokenHash,
      ),
    ).toBe(false);
  });

  it("rejects malformed tokens and hashes without throwing", () => {
    expect(verifyDomainVerificationToken("invalid", "invalid")).toBe(false);
    expect(
      verifyDomainVerificationToken("invalid", "a".repeat(64)),
    ).toBe(false);
    expect(
      verifyDomainVerificationToken(
        "A".repeat(43),
        "not-a-valid-hash",
      ),
    ).toBe(false);
  });
});