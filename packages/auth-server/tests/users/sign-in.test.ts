import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authUserFindFirst: vi.fn(),
  organizationSsoDomainFindFirst: vi.fn(),
  hashPassword: vi.fn(() => Promise.resolve("dummy-password-hash")),
  verifyPassword: vi.fn(),
  createSession: vi.fn(),
  createMfaChallenge: vi.fn(),
  consumeRateLimit: vi.fn(),
  analyticsEventCreate: vi.fn(),
  environmentFindUnique: vi.fn(),
  loginEventFindFirst: vi.fn(),
  loginEventCreate: vi.fn(),
}));

vi.mock("database", () => ({
  prisma: {
    environment: {
      findUnique: mocks.environmentFindUnique,
    },
    authUser: {
      findFirst: mocks.authUserFindFirst,
    },
    organizationSsoDomain: {
      findFirst: mocks.organizationSsoDomainFindFirst,
    },
    authAnalyticsEvent: {
      create: mocks.analyticsEventCreate,
    },
    authLoginEvent: {
      findFirst: mocks.loginEventFindFirst,
      create: mocks.loginEventCreate,
    },
  },
}));

vi.mock("@knock/auth-core", () => ({
  hashPassword: mocks.hashPassword,
  verifyPassword: mocks.verifyPassword,
}));

vi.mock("../../src/sessions/create-session", () => ({
  createSession: mocks.createSession,
}));

vi.mock("../../src/mfa/challenges", () => ({
  createMfaChallenge: mocks.createMfaChallenge,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

import { signIn } from "../../src/users/sign-in";

const ENVIRONMENT_ID = "env_test";
const USER_ID = "user_test";
const PASSWORD = "CorrectPassword123!";

const session = {
  token: "session_token_test",
  session: {
    id: "session_test",
    userId: USER_ID,
    expiresAt: new Date("2027-01-01T00:00:00.000Z"),
  },
};

function makeUser(mfaEnabled = false) {
  return {
    id: USER_ID,
    environmentId: ENVIRONMENT_ID,
    email: "test@example.com",
    username: "testuser",
    firstName: "Test",
    lastName: "User",
    imageUrl: null,
    emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    mfaCredential: {
      enabledAt: mfaEnabled ? new Date("2026-11-01T00:00:00.000Z") : null,
    },
    password: {
      passwordHash: "stored-password-hash",
    },
  };
}

const baseInput = {
  environmentId: ENVIRONMENT_ID,
  email: " TEST@EXAMPLE.COM ",
  password: PASSWORD,
  ipAddress: "127.0.0.1",
  userAgent: "Knock test browser",
};

describe("signIn", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.verifyPassword.mockResolvedValue(true);

    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 5,
      remaining: 4,
      retryAfterSeconds: 1,
    });

    mocks.authUserFindFirst.mockResolvedValue(makeUser(false));
    mocks.organizationSsoDomainFindFirst.mockResolvedValue(null);

    mocks.createSession.mockResolvedValue(session);

    mocks.createMfaChallenge.mockResolvedValue({
      challengeToken: "challenge_token_test",
      expiresIn: 300,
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
    mocks.loginEventFindFirst.mockResolvedValue(null);
    mocks.loginEventCreate.mockResolvedValue({ id: "login_event" });
  });

  it("returns an MFA challenge without creating a session", async () => {
    mocks.authUserFindFirst.mockResolvedValue(makeUser(true));

    const result = await signIn({
      ...baseInput,
      mfaContext: {
        environmentId: ENVIRONMENT_ID,
        state: "oauth_state_test",
      },
    });

    expect(result).toEqual({
      mfaRequired: true,
      challengeToken: "challenge_token_test",
      expiresIn: 300,
    });

    expect(mocks.createMfaChallenge).toHaveBeenCalledWith({
      environmentId: ENVIRONMENT_ID,
      userId: USER_ID,
      ipAddress: "127.0.0.1",
      userAgent: "Knock test browser",
      context: {
        environmentId: ENVIRONMENT_ID,
        state: "oauth_state_test",
      },
    });

    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("creates a session when MFA is not enabled", async () => {
    const result = await signIn(baseInput);

    expect(result).toEqual({
      mfaRequired: false,
      user: {
        id: USER_ID,
        environmentId: ENVIRONMENT_ID,
        email: "test@example.com",
        username: "testuser",
        firstName: "Test",
        lastName: "User",
        imageUrl: null,
        emailVerifiedAt: expect.any(Date),
        createdAt: expect.any(Date),
      },
      session,
    });

    expect(mocks.createSession).toHaveBeenCalledWith({
      environmentId: ENVIRONMENT_ID,
      userId: USER_ID,
      ipAddress: "127.0.0.1",
      userAgent: "Knock test browser",
    });

    expect(mocks.createMfaChallenge).not.toHaveBeenCalled();
  });

  it("normalizes email before querying the user", async () => {
    await signIn(baseInput);

    expect(mocks.authUserFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environmentId: ENVIRONMENT_ID,
          normalizedEmail: "test@example.com",
          disabledAt: null,
        },
      }),
    );
  });

  it("supports case-insensitive username sign-in", async () => {
    await signIn({
      ...baseInput,
      email: undefined,
      identifier: "  TestUser ",
    });

    expect(mocks.authUserFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environmentId: ENVIRONMENT_ID,
          username: { equals: "testuser", mode: "insensitive" },
          disabledAt: null,
        },
      }),
    );
    expect(mocks.consumeRateLimit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        namespace: "sign-in:email",
        identifier: `${ENVIRONMENT_ID}:testuser`,
      }),
    );
  });

  it("rejects malformed usernames before querying the user", async () => {
    await expect(
      signIn({
        ...baseInput,
        email: undefined,
        identifier: "ab",
      }),
    ).rejects.toThrow("Invalid email or password.");

    expect(mocks.authUserFindFirst).not.toHaveBeenCalled();
  });

  it("does not allow username sign-in to bypass enforced organization SSO", async () => {
    mocks.organizationSsoDomainFindFirst.mockResolvedValue({
      organization: {
        ssoConnection: { enforceSso: true },
      },
    });

    await expect(
      signIn({
        ...baseInput,
        email: undefined,
        identifier: "testuser",
      }),
    ).rejects.toMatchObject({ code: "SSO_REQUIRED" });

    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("does not expose password or MFA credential fields in the returned user", async () => {
    const result = await signIn(baseInput);

    expect(result.mfaRequired).toBe(false);

    if (result.mfaRequired) {
      throw new Error("Expected a non-MFA sign-in result.");
    }

    expect(result.user).not.toHaveProperty("password");
    expect(result.user).not.toHaveProperty("mfaCredential");
  });

  it("rejects an incorrect password without creating a session or challenge", async () => {
    mocks.verifyPassword.mockResolvedValue(false);

    await expect(signIn(baseInput)).rejects.toThrow(
      "Invalid email or password.",
    );

    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.createMfaChallenge).not.toHaveBeenCalled();
  });

  it("performs dummy password verification when the user does not exist", async () => {
    mocks.authUserFindFirst.mockResolvedValue(null);

    await expect(signIn(baseInput)).rejects.toThrow(
      "Invalid email or password.",
    );

    expect(mocks.verifyPassword).toHaveBeenCalledWith(
      PASSWORD,
      "dummy-password-hash",
    );

    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.createMfaChallenge).not.toHaveBeenCalled();
  });

  it("performs dummy password verification when the user has no password", async () => {
    mocks.authUserFindFirst.mockResolvedValue({
      ...makeUser(false),
      password: null,
    });

    await expect(signIn(baseInput)).rejects.toThrow(
      "Invalid email or password.",
    );

    expect(mocks.verifyPassword).toHaveBeenCalledWith(
      PASSWORD,
      "dummy-password-hash",
    );

    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects an empty password before querying the database", async () => {
    await expect(
      signIn({
        ...baseInput,
        password: "",
      }),
    ).rejects.toThrow("Invalid email or password.");

    expect(mocks.authUserFindFirst).not.toHaveBeenCalled();
  });

  it("rejects passwords exceeding the UTF-8 byte limit", async () => {
    await expect(
      signIn({
        ...baseInput,
        password: "a".repeat(1025),
      }),
    ).rejects.toThrow("Invalid email or password.");

    expect(mocks.authUserFindFirst).not.toHaveBeenCalled();
  });

  it("enforces the email rate limit before querying the user", async () => {
    mocks.consumeRateLimit.mockResolvedValueOnce({
      allowed: false,
      limit: 5,
      remaining: 0,
      retryAfterSeconds: 60,
    });

    await expect(signIn(baseInput)).rejects.toThrow();

    expect(mocks.authUserFindFirst).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.createMfaChallenge).not.toHaveBeenCalled();
  });

  it("passes the normalized email and environment to the rate limiter", async () => {
    await signIn(baseInput);

    expect(mocks.consumeRateLimit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        namespace: "sign-in:email",
        identifier: `${ENVIRONMENT_ID}:test@example.com`,
        limit: 5,
        windowSeconds: 900,
      }),
    );
  });

  it("enforces the IP rate limit before querying the user", async () => {
    mocks.consumeRateLimit
      .mockResolvedValueOnce({
        allowed: true,
        limit: 5,
        remaining: 4,
        retryAfterSeconds: 1,
      })
      .mockResolvedValueOnce({
        allowed: false,
        limit: 30,
        remaining: 0,
        retryAfterSeconds: 60,
      });

    await expect(signIn(baseInput)).rejects.toThrow();

    expect(mocks.consumeRateLimit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        namespace: "sign-in:ip",
        identifier: `${ENVIRONMENT_ID}:127.0.0.1`,
        limit: 30,
        windowSeconds: 900,
      }),
    );

    expect(mocks.authUserFindFirst).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.createMfaChallenge).not.toHaveBeenCalled();
  });

  it("does not apply the IP limiter when no trusted IP is supplied", async () => {
    await signIn({
      ...baseInput,
      ipAddress: undefined,
    });

    expect(mocks.consumeRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.consumeRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: "sign-in:email",
        identifier: `${ENVIRONMENT_ID}:test@example.com`,
      }),
    );
  });
  it("does not create a session if MFA challenge creation fails", async () => {
    mocks.authUserFindFirst.mockResolvedValue(makeUser(true));
    mocks.createMfaChallenge.mockRejectedValue(
      new Error("Challenge service unavailable."),
    );

    await expect(signIn(baseInput)).rejects.toThrow(
      "Challenge service unavailable.",
    );

    expect(mocks.createSession).not.toHaveBeenCalled();
  });
});
