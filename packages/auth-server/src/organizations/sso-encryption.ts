import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function getEncryptionKey(): Buffer {
  const encoded = process.env.Knock_SSO_ENCRYPTION_KEY;

  if (!encoded) {
    throw new Error(
      "SSO encryption is not configured. Set Knock_SSO_ENCRYPTION_KEY.",
    );
  }

  const key = Buffer.from(encoded, "base64");

  if (
    key.length !== 32 ||
    key.toString("base64").replace(/=+$/g, "") !== encoded.replace(/=+$/g, "")
  ) {
    throw new Error(
      "Knock_SSO_ENCRYPTION_KEY must be base64 for exactly 32 bytes.",
    );
  }

  return key;
}

export function encryptSsoSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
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

export function decryptSsoSecret(encrypted: string): string {
  const [version, encodedIv, encodedTag, encodedCiphertext, ...extra] =
    encrypted.split(".");

  if (
    version !== "v1" ||
    !encodedIv ||
    !encodedTag ||
    !encodedCiphertext ||
    extra.length > 0
  ) {
    throw new Error("Invalid encrypted SSO secret.");
  }

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      Buffer.from(encodedIv, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));

    return Buffer.concat([
      decipher.update(Buffer.from(encodedCiphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Unable to decrypt the stored SSO secret.");
  }
}
