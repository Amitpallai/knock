import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const DOMAIN_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export type GeneratedDomainVerificationToken = {
  token: string;
  tokenHash: string;
  expiresAt: Date;
};

export function generateDomainVerificationToken(
  now: Date = new Date(),
): GeneratedDomainVerificationToken {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("Invalid verification token creation time.");
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashDomainVerificationToken(token);

  return {
    token,
    tokenHash,
    expiresAt: new Date(now.getTime() + DOMAIN_VERIFICATION_TTL_MS),
  };
}

export function hashDomainVerificationToken(token: string): string {
  if (
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    throw new Error("Invalid domain verification token.");
  }

  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function verifyDomainVerificationToken(
  token: string,
  expectedHash: string,
): boolean {
  if (
    typeof expectedHash !== "string" ||
    !/^[a-f0-9]{64}$/i.test(expectedHash)
  ) {
    return false;
  }

  try {
    const actual = Buffer.from(
      hashDomainVerificationToken(token),
      "hex",
    );
    const expected = Buffer.from(expectedHash, "hex");

    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
