import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { MfaError } from "@knock/auth-server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  disableMfa: vi.fn(),
  regenerateMfaRecoveryCodes: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@knock/auth-server", () => ({
  disableMfa: mocks.disableMfa,
  regenerateMfaRecoveryCodes: mocks.regenerateMfaRecoveryCodes,
  MfaError: class MfaError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

import { POST as DISABLE } from "./disable/route";
import { POST as REGENERATE } from "./recovery-codes/regenerate/route";

const ORIGIN = "http://localhost:3000";
const USER_ID = "user_123";
const ENVIRONMENT_ID = "env_123";

const auth = {
  environmentId: ENVIRONMENT_ID,
  session: { id: "session_123", userId: USER_ID },
  cookieName: "knock_session",
  isProduction: false,
};

const proof = {
  password: "correct-password",
  code: "123456",
};

function makeRequest(path: string, body: unknown = proof) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("customer MFA management API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(auth);
    mocks.disableMfa.mockResolvedValue(undefined);
    mocks.regenerateMfaRecoveryCodes.mockResolvedValue({
      recoveryCodes: [
        "AAAA-BBBB-CCCC-DDDD",
        "EEEE-FFFF-GGGG-HHHH",
      ],
    });
  });

  it("disables MFA after authenticated reauthentication", async () => {
    const response = await DISABLE(
      makeRequest("/api/v1/auth/mfa/disable"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      enabled: false,
    });
    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );
    expect(mocks.disableMfa).toHaveBeenCalledWith({
      environmentId: ENVIRONMENT_ID,
      userId: USER_ID,
      password: proof.password,
      code: proof.code,
    });
  });

  it("regenerates recovery codes and returns them once", async () => {
    const response = await REGENERATE(
      makeRequest("/api/v1/auth/mfa/recovery-codes/regenerate"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      recoveryCodes: [
        "AAAA-BBBB-CCCC-DDDD",
        "EEEE-FFFF-GGGG-HHHH",
      ],
    });
    expect(mocks.regenerateMfaRecoveryCodes).toHaveBeenCalledWith({
      environmentId: ENVIRONMENT_ID,
      userId: USER_ID,
      password: proof.password,
      code: proof.code,
    });
  });

  it.each([
    ["disable", DISABLE, "/api/v1/auth/mfa/disable", mocks.disableMfa],
    ["regenerate", REGENERATE, "/api/v1/auth/mfa/recovery-codes/regenerate", mocks.regenerateMfaRecoveryCodes],
  ] as const)(
    "%s returns the authentication response when access is denied",
    async (_name, handler, path, service) => {
      mocks.authenticateCustomerSession.mockResolvedValue({
        response: NextResponse.json(
          { error: "Authentication is required." },
          { status: 401 },
        ),
      });

      const response = await handler(makeRequest(path));

      expect(response.status).toBe(401);
      expect(service).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["disable", DISABLE, "/api/v1/auth/mfa/disable", mocks.disableMfa],
    ["regenerate", REGENERATE, "/api/v1/auth/mfa/recovery-codes/regenerate", mocks.regenerateMfaRecoveryCodes],
  ] as const)(
    "%s rejects unexpected request fields",
    async (_name, handler, path, service) => {
      const response = await handler(
        makeRequest(path, { ...proof, userId: "another-user" }),
      );

      expect(response.status).toBe(400);
      expect(service).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["disable", DISABLE, "/api/v1/auth/mfa/disable", mocks.disableMfa],
    ["regenerate", REGENERATE, "/api/v1/auth/mfa/recovery-codes/regenerate", mocks.regenerateMfaRecoveryCodes],
  ] as const)(
    "%s maps invalid reauthentication proof to HTTP 401",
    async (_name, handler, path, service) => {
      service.mockRejectedValue(
        new MfaError("Password or verification code is invalid.", "INVALID_PROOF"),
      );

      const response = await handler(makeRequest(path));

      expect(response.status).toBe(401);
    },
  );

  it.each([
    ["disable", DISABLE, "/api/v1/auth/mfa/disable", mocks.disableMfa],
    ["regenerate", REGENERATE, "/api/v1/auth/mfa/recovery-codes/regenerate", mocks.regenerateMfaRecoveryCodes],
  ] as const)(
    "%s maps rate limits to HTTP 429",
    async (_name, handler, path, service) => {
      service.mockRejectedValue(
        new MfaError("Too many MFA attempts.", "RATE_LIMITED"),
      );

      const response = await handler(makeRequest(path));

      expect(response.status).toBe(429);
    },
  );

  it("maps an MFA-not-enabled error to HTTP 409", async () => {
    mocks.disableMfa.mockRejectedValue(
      new MfaError("Authenticator MFA is not enabled.", "MFA_NOT_ENABLED"),
    );

    const response = await DISABLE(
      makeRequest("/api/v1/auth/mfa/disable"),
    );

    expect(response.status).toBe(409);
  });
});
