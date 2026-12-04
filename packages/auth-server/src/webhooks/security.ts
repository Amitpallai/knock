import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { isIP } from "node:net";

export type WebhookSecurityErrorCode =
  | "INVALID_INPUT"
  | "CONFIGURATION"
  | "DECRYPTION_FAILED";

export class WebhookSecurityError extends Error {
  constructor(
    message: string,
    public readonly code: WebhookSecurityErrorCode,
  ) {
    super(message);
    this.name = "WebhookSecurityError";
  }
}

function getEncryptionKey(): Buffer {
  const encoded = process.env.Knock_WEBHOOK_ENCRYPTION_KEY;

  if (!encoded) {
    throw new WebhookSecurityError(
      "Webhook encryption is not configured. Set Knock_WEBHOOK_ENCRYPTION_KEY.",
      "CONFIGURATION",
    );
  }

  const key = Buffer.from(encoded, "base64");

  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new WebhookSecurityError(
      "Knock_WEBHOOK_ENCRYPTION_KEY must be canonical base64 for exactly 32 bytes.",
      "CONFIGURATION",
    );
  }

  return key;
}

export function hashWebhookSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString("base64url")}`;
}

export function encryptWebhookSecret(secret: string): string {
  if (!secret || secret.length > 256) {
    throw new WebhookSecurityError(
      "A valid webhook secret is required.",
      "INVALID_INPUT",
    );
  }

  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from("knock:webhook-secret:v1", "utf8"));

  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);

  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptWebhookSecret(encrypted: string): string {
  const parts = encrypted.split(".");

  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new WebhookSecurityError(
      "Stored webhook secret has an unsupported format.",
      "DECRYPTION_FAILED",
    );
  }

  try {
    const ivPart = parts[1];
    const tagPart = parts[2];
    const ciphertextPart = parts[3];

    if (!ivPart || !tagPart || !ciphertextPart) {
      throw new Error("Encrypted secret is missing a component.");
    }

    const key = getEncryptionKey();
    const iv = Buffer.from(ivPart, "base64url");
    const tag = Buffer.from(tagPart, "base64url");
    const ciphertext = Buffer.from(ciphertextPart, "base64url");

    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
      throw new Error("Invalid encrypted secret components.");
    }

    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from("knock:webhook-secret:v1", "utf8"));
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof WebhookSecurityError) throw error;

    throw new WebhookSecurityError(
      "Unable to decrypt the stored webhook secret.",
      "DECRYPTION_FAILED",
    );
  }
}

export function verifyWebhookSecretHash(
  secret: string,
  expectedHash: string,
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expectedHash)) return false;

  const actual = Buffer.from(hashWebhookSecret(secret), "hex");
  const expected = Buffer.from(expectedHash, "hex");

  return actual.length === expected.length &&
    timingSafeEqual(actual, expected);
}

export function signWebhookPayload(
  secret: string,
  timestamp: number,
  rawBody: string,
): string {
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new WebhookSecurityError(
      "A valid webhook timestamp is required.",
      "INVALID_INPUT",
    );
  }

  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");

  return `v1=${digest}`;
}

export function validateWebhookUrl(
  input: string,
  options: { allowLocalhost?: boolean } = {},
): string {
  if (typeof input !== "string" || input.length > 2048) {
    throw new WebhookSecurityError(
      "Webhook URL must be a valid URL no longer than 2048 characters.",
      "INVALID_INPUT",
    );
  }

  let url: URL;

  try {
    url = new URL(input);
  } catch {
    throw new WebhookSecurityError("Webhook URL is invalid.", "INVALID_INPUT");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new WebhookSecurityError(
      "Webhook URLs must use HTTPS.",
      "INVALID_INPUT",
    );
  }

  if (url.username || url.password || url.hash) {
    throw new WebhookSecurityError(
      "Webhook URLs cannot contain credentials or fragments.",
      "INVALID_INPUT",
    );
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const ipVersion = isIP(hostname);

  if (ipVersion !== 0) {
    throw new WebhookSecurityError(
      "IP-literal webhook URLs are not permitted. Use a public DNS hostname.",
      "INVALID_INPUT",
    );
  }

  const isLocalhost =
    hostname === "localhost" ||
    hostname.endsWith(".localhost");

  if (url.protocol === "http:") {
    if (!options.allowLocalhost || !isLocalhost) {
      throw new WebhookSecurityError(
        "Webhook URLs must use HTTPS. HTTP is allowed only for localhost in development.",
        "INVALID_INPUT",
      );
    }
  }

  if (
    isLocalhost &&
    (!options.allowLocalhost || process.env.NODE_ENV === "production")
  ) {
    throw new WebhookSecurityError(
      "Localhost webhook destinations are not permitted.",
      "INVALID_INPUT",
    );
  }

  if (
    hostname === "metadata.google.internal" ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".local") ||
    hostname === "metadata"
  ) {
    throw new WebhookSecurityError(
      "Private or metadata hostnames are not permitted.",
      "INVALID_INPUT",
    );
  }

  if (!isLocalhost && !hostname.includes(".")) {
    throw new WebhookSecurityError(
      "Webhook hostname must be a fully qualified public DNS name.",
      "INVALID_INPUT",
    );
  }

  if (url.port) {
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new WebhookSecurityError(
        "Webhook URL contains an invalid port.",
        "INVALID_INPUT",
      );
    }
  }

  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new WebhookSecurityError(
      "Production webhook URLs must use HTTPS.",
      "INVALID_INPUT",
    );
  }

  url.hostname = hostname;
  return url.toString();
}