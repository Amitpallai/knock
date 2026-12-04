import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;

function encodeBase32(input: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (const byte of input) {
    value = (value << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

function decodeBase32(input: string): Buffer {
  const normalized = input.replace(/=+$/u, "").toUpperCase();

  if (
    normalized.length === 0 ||
    !/^[A-Z2-7]+$/u.test(normalized)
  ) {
    throw new Error("Invalid authenticator secret.");
  }

  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (const character of normalized) {
    const index = BASE32_ALPHABET.indexOf(character);

    value = (value << 5) | index;
    bits += 5;

    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(output);
}

function getEncryptionKey(): Buffer {
  const encoded = process.env.KNOCK_MFA_ENCRYPTION_KEY;

  if (!encoded) {
    throw new Error("MFA encryption is not configured.");
  }

  const key = Buffer.from(encoded, "base64");

  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new Error("MFA encryption configuration is invalid.");
  }

  return key;
}

export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function generateTotp(
  secret: string,
  timestampMs = Date.now(),
  digits = TOTP_DIGITS,
): string {
  if (!Number.isInteger(digits) || digits < 6 || digits > 8) {
    throw new Error("Invalid TOTP digit count.");
  }

  const key = decodeBase32(secret);
  const counter = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);

  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));

  const digest = createHmac("sha1", key).update(message).digest();
  const offset = digest[digest.length - 1]! & 0x0f;

  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  return String(binary % 10 ** digits).padStart(digits, "0");
}

/**
 * Returns the matched time-step, or null if the code is invalid.
 * The caller must atomically persist lastUsedStep to prevent replay.
 */
export function verifyTotp(
  secret: string,
  code: string,
  timestampMs = Date.now(),
  window = 1,
): number | null {
  if (
    typeof code !== "string" ||
    !/^\d{6}$/u.test(code) ||
    !Number.isInteger(window) ||
    window < 0 ||
    window > 2
  ) {
    return null;
  }

  const currentStep = Math.floor(
    timestampMs / 1000 / TOTP_PERIOD_SECONDS,
  );

  const supplied = Buffer.from(code, "utf8");

  for (
    let step = currentStep - window;
    step <= currentStep + window;
    step += 1
  ) {
    if (step < 0) continue;

    const expected = Buffer.from(
      generateTotp(secret, step * TOTP_PERIOD_SECONDS * 1000),
      "utf8",
    );

    if (
      supplied.length === expected.length &&
      timingSafeEqual(supplied, expected)
    ) {
      return step;
    }
  }

  return null;
}

export function encryptTotpSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    iv,
  );

  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);

  const tag = cipher.getAuthTag();

  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptTotpSecret(encrypted: string): string {
  const parts = encrypted.split(".");

  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Stored MFA secret has an unsupported format.");
  }

  try {
    const [, ivPart, tagPart, ciphertextPart] = parts;

    if (!ivPart || !tagPart || !ciphertextPart) {
      throw new Error("Invalid encrypted MFA secret.");
    }

    const iv = Buffer.from(ivPart, "base64url");
    const tag = Buffer.from(tagPart, "base64url");
    const ciphertext = Buffer.from(ciphertextPart, "base64url");

    if (
      iv.length !== 12 ||
      tag.length !== 16 ||
      iv.toString("base64url") !== ivPart ||
      tag.toString("base64url") !== tagPart ||
      ciphertext.toString("base64url") !== ciphertextPart
    ) {
      throw new Error("Invalid encrypted MFA secret.");
    }

    const decipher = createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      iv,
    );

    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Unable to decrypt the MFA secret.");
  }
}

export function buildTotpUri(
  secret: string,
  accountName: string,
  issuer = "Knock",
): string {
  const label = `${issuer}:${accountName}`;

  const parameters = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });

  return `otpauth://totp/${encodeURIComponent(label)}?${parameters.toString()}`;
}
