import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authUserCreate: vi.fn(),
  passwordCredentialCreate: vi.fn(),
  transaction: vi.fn(),
  hashPassword: vi.fn(),
  createSession: vi.fn(),
  consumeRateLimit: vi.fn(),
  validateNewPassword: vi.fn(),
  analyticsEventCreate: vi.fn(),
  environmentFindUnique: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    environment: {
      findUnique: mocks.environmentFindUnique,
    },
    $transaction: mocks.transaction,
    authAnalyticsEvent: {
      create: mocks.analyticsEventCreate,
    },
  },
}));

vi.mock("@knock/auth-core", () => ({
  hashPassword: mocks.hashPassword,
}));

vi.mock("../../src/sessions/create-session", () => ({
  createSession: mocks.createSession,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

vi.mock("../../src/users/account-security", () => ({
  validateNewPassword: mocks.validateNewPassword,
}));

import { registerUser } from "../../src/users/register-user";

const user = {
  id: "user_test",
  environmentId: "env_test",
  email: "person@example.com",
  username: "testuser",
};

describe("registerUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 3,
      remaining: 2,
      retryAfterSeconds: 1,
    });
    mocks.hashPassword.mockResolvedValue("hashed-password");
    mocks.authUserCreate.mockResolvedValue(user);
    mocks.passwordCredentialCreate.mockResolvedValue({});
    mocks.transaction.mockImplementation(
      async (callback: (tx: unknown) => unknown) =>
        callback({
          authUser: { create: mocks.authUserCreate },
          passwordCredential: { create: mocks.passwordCredentialCreate },
        }),
    );
    mocks.createSession.mockResolvedValue({
      token: "session-token",
      session: { expiresAt: new Date("2027-01-01T00:00:00.000Z") },
    });
    mocks.analyticsEventCreate.mockResolvedValue({ id: "analytics_event" });
    mocks.environmentFindUnique.mockResolvedValue({
      passwordBreachProtectionEnabled: false,
      bruteForceProtectionEnabled: true,
      suspiciousLoginProtectionEnabled: true,
      loginNotificationsEnabled: false,
      trustedDevicesEnabled: false,
      impossibleTravelEnabled: false,
      ipReputationProtectionEnabled: false,
      botProtectionEnabled: false,
      adaptiveMfaEnabled: false,
      adaptiveMfaRiskThreshold: 70,
      requireHardwareSecurityKey: false,
      webauthnResidentKeyPolicy: "required",
      webauthnUserVerificationPolicy: "required",
    });
  });

  it("normalizes an optional username before creating the account", async () => {
    await registerUser({
      environmentId: "env_test",
      email: " PERSON@example.com ",
      password: "a-secure-password",
      username: " TestUser ",
    });

    expect(mocks.authUserCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          normalizedEmail: "person@example.com",
          username: "testuser",
        }),
      }),
    );
  });

  it("rejects invalid usernames before writing the account", async () => {
    await expect(
      registerUser({
        environmentId: "env_test",
        email: "person@example.com",
        password: "a-secure-password",
        username: "ab",
      }),
    ).rejects.toThrow("Username must be 3-30 characters");

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("maps uniqueness conflicts to an account creation conflict", async () => {
    mocks.transaction.mockRejectedValue({ code: "P2002" });

    await expect(
      registerUser({
        environmentId: "env_test",
        email: "person@example.com",
        password: "a-secure-password",
        username: "testuser",
      }),
    ).rejects.toThrow(
      "An account with this email or username already exists.",
    );
  });
});
