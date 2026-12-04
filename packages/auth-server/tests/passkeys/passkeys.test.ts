import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateAuthenticationOptions: vi.fn(),
  generateRegistrationOptions: vi.fn(),
  verifyAuthenticationResponse: vi.fn(),
  verifyRegistrationResponse: vi.fn(),
  authUserFindFirst: vi.fn(),
  authPasskeyFindMany: vi.fn(),
  authPasskeyCreate: vi.fn(),
  authPasskeyFindFirst: vi.fn(),
  authPasskeyUpdateMany: vi.fn(),
  authPasskeyDeleteMany: vi.fn(),
  getRedisClient: vi.fn(),
  consumeRateLimit: vi.fn(),
  createSession: vi.fn(),
  createMfaChallenge: vi.fn(),
  redis: {
    status: "ready",
    connect: vi.fn(),
    set: vi.fn(),
    eval: vi.fn(),
  },
}));

vi.mock("@simplewebauthn/server", () => ({
  generateAuthenticationOptions: mocks.generateAuthenticationOptions,
  generateRegistrationOptions: mocks.generateRegistrationOptions,
  verifyAuthenticationResponse: mocks.verifyAuthenticationResponse,
  verifyRegistrationResponse: mocks.verifyRegistrationResponse,
}));

vi.mock("database", () => ({
  prisma: {
    authUser: { findFirst: mocks.authUserFindFirst },
    authPasskey: {
      findMany: mocks.authPasskeyFindMany,
      create: mocks.authPasskeyCreate,
      findFirst: mocks.authPasskeyFindFirst,
      updateMany: mocks.authPasskeyUpdateMany,
      deleteMany: mocks.authPasskeyDeleteMany,
    },
  },
}));

vi.mock("../../src/redis/client", () => ({
  getRedisClient: mocks.getRedisClient,
}));

vi.mock("../../src/redis/rate-limit", () => ({
  consumeRateLimit: mocks.consumeRateLimit,
}));

vi.mock("../../src/sessions/create-session", () => ({
  createSession: mocks.createSession,
}));

vi.mock("../../src/mfa/challenges", () => ({
  createMfaChallenge: mocks.createMfaChallenge,
}));

import {
  PasskeyError,
  startPasskeyAuthentication,
  startPasskeyRegistration,
  verifyPasskeyAuthentication,
  verifyPasskeyRegistration,
} from "../../src/passkeys/passkeys";

const context = {
  environmentId: "env_123",
  environmentName: "Production",
  applicationName: "Example",
  redirectUri: "https://example.com/callback",
  state: "oauth-state",
  codeChallenge: "a".repeat(43),
  scopes: ["profile"],
};

const authenticationResponse = {
  id: "credential-id",
  rawId: "credential-id",
  type: "public-key" as const,
  response: {
    clientDataJSON: "client-data",
    authenticatorData: "authenticator-data",
    signature: "signature",
    userHandle: Buffer.from("user_123").toString("base64url"),
  },
  clientExtensionResults: {},
};

const registrationResponse = {
  id: "credential-id",
  rawId: "credential-id",
  type: "public-key" as const,
  response: {
    clientDataJSON: "client-data",
    attestationObject: "attestation",
  },
  clientExtensionResults: {},
};

function storedChallenge() {
  const serialized = mocks.redis.set.mock.calls[0]?.[1];
  return JSON.parse(String(serialized)) as Record<string, unknown>;
}

describe("passkey authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PASSKEY_RP_ID", "example.com");
    vi.stubEnv("PASSKEY_ORIGIN", "https://auth.example.com");
    vi.stubEnv("NODE_ENV", "test");
    mocks.redis.status = "ready";
    mocks.redis.connect.mockResolvedValue(undefined);
    mocks.redis.set.mockResolvedValue("OK");
    mocks.getRedisClient.mockReturnValue(mocks.redis);
    mocks.consumeRateLimit.mockResolvedValue({
      allowed: true,
      limit: 20,
      remaining: 19,
      retryAfterSeconds: 1,
    });
    mocks.generateRegistrationOptions.mockResolvedValue({
      challenge: "registration-challenge",
    });
    mocks.generateAuthenticationOptions.mockResolvedValue({
      challenge: "authentication-challenge",
    });
    mocks.verifyRegistrationResponse.mockResolvedValue({
      verified: true,
      registrationInfo: {
        credential: {
          id: "credential-id",
          publicKey: new Uint8Array([1, 2]),
          counter: 0,
          transports: ["internal"],
        },
        credentialDeviceType: "multiDevice",
        credentialBackedUp: true,
      },
    });
    mocks.authUserFindFirst.mockResolvedValue({
      id: "user_123",
      email: "person@example.com",
      username: null,
      firstName: "Test",
      lastName: "User",
      passkeys: [],
    });
    mocks.authPasskeyCreate.mockResolvedValue({
      id: "passkey_123",
      name: "Laptop",
      deviceType: "multiDevice",
      backedUp: true,
      createdAt: new Date(),
      lastUsedAt: null,
    });
    mocks.authPasskeyFindFirst.mockResolvedValue({
      id: "passkey_123",
      credentialId: "credential-id",
      publicKey: "AQI",
      counter: 2,
      transports: ["internal"],
      userId: "user_123",
      user: {
        id: "user_123",
        environmentId: "env_123",
        disabledAt: null,
        mfaCredential: { enabledAt: null },
      },
    });
    mocks.authPasskeyUpdateMany.mockResolvedValue({ count: 1 });
    mocks.createSession.mockResolvedValue({
      token: "session-token",
      session: { expiresAt: new Date("2026-12-01T00:00:00.000Z") },
    });
    mocks.createMfaChallenge.mockResolvedValue({
      challengeToken: "mfa-token",
      expiresIn: 300,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("requires the configured relying-party origin", async () => {
    await expect(
      startPasskeyAuthentication({
        environmentId: "env_123",
        context,
        origin: "https://attacker.example",
      }),
    ).rejects.toMatchObject<Partial<PasskeyError>>({
      code: "CONFIGURATION",
    });

    expect(mocks.generateAuthenticationOptions).not.toHaveBeenCalled();
  });

  it("creates a user-verified discoverable passkey registration challenge", async () => {
    const result = await startPasskeyRegistration({
      environmentId: "env_123",
      userId: "user_123",
      origin: "https://auth.example.com",
    });

    expect(result.requestId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mocks.generateRegistrationOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        rpID: "example.com",
        userID: Buffer.from("user_123"),
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
      }),
    );
    expect(mocks.redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^knock:passkey:/),
      expect.any(String),
      "EX",
      300,
      "NX",
    );
  });

  it("verifies and stores a passkey credential", async () => {
    await startPasskeyRegistration({
      environmentId: "env_123",
      userId: "user_123",
      origin: "https://auth.example.com",
    });
    mocks.redis.eval.mockResolvedValue(JSON.stringify(storedChallenge()));

    const result = await verifyPasskeyRegistration({
      environmentId: "env_123",
      userId: "user_123",
      requestId: "R".repeat(43),
      response: registrationResponse,
      name: "Laptop",
    });

    expect(result).toMatchObject({ id: "passkey_123", name: "Laptop" });
    expect(mocks.verifyRegistrationResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedChallenge: "registration-challenge",
        expectedOrigin: "https://auth.example.com",
        expectedRPID: "example.com",
        requireUserVerification: true,
      }),
    );
    expect(mocks.authPasskeyCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        credentialId: "credential-id",
        publicKey: "AQI",
        counter: 0,
        deviceType: "multiDevice",
        backedUp: true,
        name: "Laptop",
      }),
      select: expect.any(Object),
    });
  });

  it("consumes the challenge, advances the signature counter, and creates a session", async () => {
    await startPasskeyAuthentication({
      environmentId: "env_123",
      context,
      origin: "https://auth.example.com",
    });
    mocks.redis.eval.mockResolvedValue(JSON.stringify(storedChallenge()));
    mocks.verifyAuthenticationResponse.mockResolvedValue({
      verified: true,
      authenticationInfo: {
        newCounter: 3,
        credentialDeviceType: "multiDevice",
        credentialBackedUp: true,
      },
    });

    const result = await verifyPasskeyAuthentication({
      requestId: "A".repeat(43),
      response: authenticationResponse,
    });

    expect(mocks.redis.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("DEL"'),
      1,
      expect.stringMatching(/^knock:passkey:/),
    );
    expect(mocks.authPasskeyUpdateMany).toHaveBeenCalledWith({
      where: { id: "passkey_123", counter: 2 },
      data: expect.objectContaining({
        counter: 3,
        backedUp: true,
        lastUsedAt: expect.any(Date),
      }),
    });
    expect(mocks.createSession).toHaveBeenCalledWith({
      environmentId: "env_123",
      userId: "user_123",
      ipAddress: undefined,
      userAgent: undefined,
    });
    expect(result).toMatchObject({
      mfaRequired: false,
      session: { token: "session-token" },
      context,
    });
  });
});
