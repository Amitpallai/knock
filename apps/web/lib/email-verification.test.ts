import { afterEach, describe, expect, it, vi } from "vitest";
import { isEmailVerificationRequired } from "./email-verification";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("isEmailVerificationRequired", () => {
  it("does not require verification for an already verified account", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("Knock_DEV_SKIP_EMAIL_VERIFICATION", "false");

    expect(
      isEmailVerificationRequired(
        "amitkumarpallai907@gmail.com",
        new Date("2026-01-01T00:00:00.000Z"),
      ),
    ).toBe(false);
  });

  it("allows the explicitly configured account in local development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("Knock_DEV_SKIP_EMAIL_VERIFICATION", "true");
    vi.stubEnv(
      "Knock_DEV_SKIP_EMAIL_VERIFICATION_EMAIL",
      "amitkumarpallai907@gmail.com",
    );

    expect(
      isEmailVerificationRequired(
        "AMITKUMARPALLAI907@GMAIL.COM",
        null,
      ),
    ).toBe(false);
  });

  it("still requires verification for a different account", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("Knock_DEV_SKIP_EMAIL_VERIFICATION", "true");
    vi.stubEnv(
      "Knock_DEV_SKIP_EMAIL_VERIFICATION_EMAIL",
      "amitkumarpallai907@gmail.com",
    );

    expect(
      isEmailVerificationRequired("other@example.com", null),
    ).toBe(true);
  });

  it("does not bypass verification outside development", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("Knock_DEV_SKIP_EMAIL_VERIFICATION", "true");
    vi.stubEnv(
      "Knock_DEV_SKIP_EMAIL_VERIFICATION_EMAIL",
      "amitkumarpallai907@gmail.com",
    );

    expect(
      isEmailVerificationRequired(
        "amitkumarpallai907@gmail.com",
        null,
      ),
    ).toBe(true);
  });

  it("does not bypass verification without an explicit email allowlist", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("Knock_DEV_SKIP_EMAIL_VERIFICATION", "true");
    vi.stubEnv("Knock_DEV_SKIP_EMAIL_VERIFICATION_EMAIL", "");

    expect(
      isEmailVerificationRequired("amitkumarpallai907@gmail.com", null),
    ).toBe(true);
  });
});
