import { afterEach, describe, expect, it } from "vitest";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  generateWebhookSecret,
  hashWebhookSecret,
  signWebhookPayload,
  validateWebhookUrl,
  verifyWebhookSecretHash,
  WebhookSecurityError,
} from "../../src/webhooks/security";

const originalNodeEnv = process.env.NODE_ENV;
const originalEncryptionKey = process.env.Knock_WEBHOOK_ENCRYPTION_KEY;

function setTestKey() {
  process.env.Knock_WEBHOOK_ENCRYPTION_KEY =
    Buffer.alloc(32, 7).toString("base64");
}

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;

  if (originalEncryptionKey === undefined) {
    delete process.env.Knock_WEBHOOK_ENCRYPTION_KEY;
  } else {
    process.env.Knock_WEBHOOK_ENCRYPTION_KEY = originalEncryptionKey;
  }
});

describe("webhook security primitives", () => {
  it("generates high-entropy webhook secrets with the expected prefix", () => {
    const secret = generateWebhookSecret();

    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]+$/);
    expect(Buffer.from(secret.slice(6), "base64url")).toHaveLength(32);
  });

  it("encrypts and decrypts secrets without storing plaintext", () => {
    setTestKey();

    const secret = generateWebhookSecret();
    const encrypted = encryptWebhookSecret(secret);

    expect(encrypted).toMatch(/^v1\./);
    expect(encrypted).not.toContain(secret);
    expect(decryptWebhookSecret(encrypted)).toBe(secret);
  });

  it("rejects tampered encrypted secrets", () => {
    setTestKey();

    const encrypted = encryptWebhookSecret("whsec_test_secret");
    const parts = encrypted.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");

    expect(() => decryptWebhookSecret(parts.join("."))).toThrow(
      WebhookSecurityError,
    );
  });

  it("requires a separate canonical 32-byte encryption key", () => {
    delete process.env.Knock_WEBHOOK_ENCRYPTION_KEY;

    expect(() => encryptWebhookSecret("whsec_test")).toThrow(
      expect.objectContaining({ code: "CONFIGURATION" }),
    );

    process.env.Knock_WEBHOOK_ENCRYPTION_KEY = "not-a-valid-key";

    expect(() => encryptWebhookSecret("whsec_test")).toThrow(
      expect.objectContaining({ code: "CONFIGURATION" }),
    );
  });

  it("hashes secrets and verifies hashes without exposing plaintext", () => {
    const secret = "whsec_test_secret";
    const hash = hashWebhookSecret(secret);

    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain(secret);
    expect(verifyWebhookSecretHash(secret, hash)).toBe(true);
    expect(verifyWebhookSecretHash("wrong-secret", hash)).toBe(false);
    expect(verifyWebhookSecretHash(secret, "invalid")).toBe(false);
  });

  it("creates deterministic HMAC signatures for the same input", () => {
    const signature = signWebhookPayload(
      "whsec_test_secret",
      1_800_000_000,
      '{"type":"user.created"}',
    );

    expect(signature).toMatch(/^v1=[a-f0-9]{64}$/);
    expect(
      signWebhookPayload(
        "whsec_test_secret",
        1_800_000_000,
        '{"type":"user.created"}',
      ),
    ).toBe(signature);
    expect(
      signWebhookPayload(
        "whsec_test_secret",
        1_800_000_001,
        '{"type":"user.created"}',
      ),
    ).not.toBe(signature);
  });

  it("rejects invalid timestamps when signing", () => {
    expect(() => signWebhookPayload("secret", 0, "{}")).toThrow(
      WebhookSecurityError,
    );
    expect(() => signWebhookPayload("secret", Number.NaN, "{}")).toThrow(
      WebhookSecurityError,
    );
  });

  it("accepts HTTPS public hostnames", () => {
    expect(
      validateWebhookUrl("https://hooks.example.com/events"),
    ).toBe("https://hooks.example.com/events");
  });

  it("allows HTTP localhost only when explicitly enabled", () => {
    expect(
      validateWebhookUrl("http://localhost:3001/hook", {
        allowLocalhost: true,
      }),
    ).toBe("http://localhost:3001/hook");

    expect(() => validateWebhookUrl("http://localhost:3001/hook")).toThrow(
      WebhookSecurityError,
    );
  });

  it.each([
    "ftp://hooks.example.com",
    "https://user:pass@hooks.example.com",
    "https://hooks.example.com/path#fragment",
    "https://127.0.0.1/hook",
    "https://10.0.0.2/hook",
    "https://[::1]/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://metadata.google.internal/",
    "https://service.internal/hook",
    "https://printer.local/hook",
    "https://singlelabel/",
  ])("rejects unsafe or unsupported URL: %s", (url) => {
    expect(() => validateWebhookUrl(url)).toThrow(WebhookSecurityError);
  });

  it("rejects HTTP URLs in production", () => {
    process.env.NODE_ENV = "production";

    expect(() =>
      validateWebhookUrl("http://hooks.example.com/events", {
        allowLocalhost: true,
      }),
    ).toThrow(WebhookSecurityError);
  });

  it("does not permit localhost in production", () => {
    process.env.NODE_ENV = "production";

    expect(() =>
      validateWebhookUrl("https://localhost/events", {
        allowLocalhost: true,
      }),
    ).toThrow(WebhookSecurityError);
  });
});