import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  registerUser: vi.fn(),
  createEmailVerification: vi.fn(),
  resolvePublicEnvironment: vi.fn(),
  sendVerificationEmail: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  registerUser: mocks.registerUser,
  createEmailVerification: mocks.createEmailVerification,
  resolvePublicEnvironment: mocks.resolvePublicEnvironment,
  PublicEnvironmentResolutionError: class PublicEnvironmentResolutionError extends Error {},
  RateLimitExceededError: class RateLimitExceededError extends Error {
    retryAfterSeconds: number;
    constructor(retryAfterSeconds: number) {
      super("Rate limited");
      this.retryAfterSeconds = retryAfterSeconds;
    }
  },
}));

vi.mock("@/lib/account-security-email", () => ({
  sendVerificationEmail: mocks.sendVerificationEmail,
}));

import { POST } from "./route";

const ORIGIN = "http://localhost:3000";
const ENVIRONMENT_ID = "env_123";

function makeRequest(body: unknown) {
  return new NextRequest(`${ORIGIN}/api/v1/auth/sign-up`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      "user-agent": "Knock test",
    },
    body: JSON.stringify(body),
  });
}

const validBody = {
  email: "user@example.com",
  password: "StrongPassword123!",
};

describe("customer sign-up API route", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.resolvePublicEnvironment.mockResolvedValue({
      environmentId: ENVIRONMENT_ID,
      environmentType: "DEVELOPMENT",
      signInMethods: ["password", "email_otp", "magic_link"],
    });

    mocks.registerUser.mockResolvedValue({
      user: {
        id: "user_123",
        email: "user@example.com",
      },
      session: {
        token: "test-session-token",
        session: {
          expiresAt: new Date("2027-01-01T00:00:00.000Z"),
        },
      },
    });

    mocks.createEmailVerification.mockResolvedValue(null);
    mocks.sendVerificationEmail.mockResolvedValue(undefined);
  });

  it("rejects password sign-up when password is disabled", async () => {
    mocks.resolvePublicEnvironment.mockResolvedValue({
      environmentId: ENVIRONMENT_ID,
      environmentType: "DEVELOPMENT",
      signInMethods: ["email_otp", "magic_link", "google"],
    });

    const response = await POST(makeRequest(validBody));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: "SIGN_IN_METHOD_DISABLED",
      error: "Password sign-up is not enabled for this application.",
    });

    expect(mocks.registerUser).not.toHaveBeenCalled();
    expect(mocks.createEmailVerification).not.toHaveBeenCalled();
  });

  it("registers the user when password sign-up is enabled", async () => {
    const response = await POST(makeRequest(validBody));

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      user: {
        id: "user_123",
        email: "user@example.com",
      },
      emailVerificationRequired: true,
    });

    expect(mocks.registerUser).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENVIRONMENT_ID,
        email: validBody.email,
        password: validBody.password,
        userAgent: "Knock test",
      }),
    );

    expect(mocks.createEmailVerification).toHaveBeenCalledWith({
      environmentId: ENVIRONMENT_ID,
      userId: "user_123",
    });

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toContain("knock_session=");
  });

  it("rejects invalid sign-up details before registering a user", async () => {
    const response = await POST(
      makeRequest({
        email: "not-an-email",
        password: "short",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.registerUser).not.toHaveBeenCalled();
  });
});
