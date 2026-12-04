import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { MfaError } from "@knock/auth-server";

const mocks = vi.hoisted(() => ({
  authenticateCustomerSession: vi.fn(),
  getMfaStatus: vi.fn(),
  startMfaEnrollment: vi.fn(),
  confirmMfaEnrollment: vi.fn(),
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: mocks.authenticateCustomerSession,
}));

vi.mock("@knock/auth-server", () => ({
  getMfaStatus: mocks.getMfaStatus,
  startMfaEnrollment: mocks.startMfaEnrollment,
  confirmMfaEnrollment: mocks.confirmMfaEnrollment,
  MfaError: class MfaError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

import { GET } from "./route";
import { POST as ENROLL } from "./enroll/route";
import { POST as CONFIRM } from "./confirm/route";

const ORIGIN = "http://localhost:3000";
const USER_ID = "user_123";
const ENVIRONMENT_ID = "env_123";

const auth = {
  environmentId: ENVIRONMENT_ID,
  session: { id: "session_123", userId: USER_ID },
  cookieName: "knock_session",
  isProduction: false,
};

function makeRequest(
  method: string,
  path: string,
  body?: unknown,
  origin: string | null = ORIGIN,
) {
  const headers = new Headers();

  if (origin) headers.set("origin", origin);

  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }

  return new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("customer MFA API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authenticateCustomerSession.mockResolvedValue(auth);
    mocks.getMfaStatus.mockResolvedValue({
      enabled: false,
      enabledAt: null,
      recoveryCodesRemaining: 0,
    });
    mocks.startMfaEnrollment.mockResolvedValue({
      secret: "JBSWY3DPEHPK3PXP",
      otpauthUrl: "otpauth://totp/Knock:test?secret=JBSWY3DPEHPK3PXP",
      expiresAt: new Date("2026-11-19T19:00:00.000Z"),
    });
    mocks.confirmMfaEnrollment.mockResolvedValue({
      enabled: true,
      recoveryCodes: ["AAAA-BBBB-CCCC-DDDD"],
    });
  });

  it("returns safe MFA status for the authenticated user", async () => {
    const response = await GET(
      makeRequest("GET", "/api/v1/auth/mfa"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      mfa: {
        enabled: false,
        enabledAt: null,
        recoveryCodesRemaining: 0,
      },
    });

    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      false,
    );
    expect(mocks.getMfaStatus).toHaveBeenCalledWith(
      ENVIRONMENT_ID,
      USER_ID,
    );
  });

  it("returns the authentication response when status access is denied", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json({ error: "Authentication is required." }, {
        status: 401,
      }),
    });

    const response = await GET(
      makeRequest("GET", "/api/v1/auth/mfa"),
    );

    expect(response.status).toBe(401);
    expect(mocks.getMfaStatus).not.toHaveBeenCalled();
  });

  it("starts enrollment for the authenticated user", async () => {
    const response = await ENROLL(
      makeRequest("POST", "/api/v1/auth/mfa/enroll", {}),
    );

    expect(response.status).toBe(200);
    const result = await response.json();

    expect(result.success).toBe(true);
    expect(result.enrollment.secret).toBe("JBSWY3DPEHPK3PXP");
    expect(result.enrollment.otpauthUrl).toContain("otpauth://totp/");
    expect(mocks.authenticateCustomerSession).toHaveBeenCalledWith(
      expect.anything(),
      true,
    );
    expect(mocks.startMfaEnrollment).toHaveBeenCalledWith({
      environmentId: ENVIRONMENT_ID,
      userId: USER_ID,
    });
  });

  it("rejects enrollment without a JSON body", async () => {
    const response = await ENROLL(
      makeRequest("POST", "/api/v1/auth/mfa/enroll"),
    );

    expect(response.status).toBe(415);
    expect(mocks.startMfaEnrollment).not.toHaveBeenCalled();
  });

  it("rejects enrollment when same-origin authentication fails", async () => {
    mocks.authenticateCustomerSession.mockResolvedValue({
      response: NextResponse.json(
        { error: "Cross-origin requests are not allowed." },
        { status: 403 },
      ),
    });

    const response = await ENROLL(
      makeRequest(
        "POST",
        "/api/v1/auth/mfa/enroll",
        {},
        "https://attacker.example",
      ),
    );

    expect(response.status).toBe(403);
    expect(mocks.startMfaEnrollment).not.toHaveBeenCalled();
  });

  it("maps an enrollment rate limit to HTTP 429", async () => {
    mocks.startMfaEnrollment.mockRejectedValue(
      new MfaError("Too many MFA attempts.", "RATE_LIMITED"),
    );

    const response = await ENROLL(
      makeRequest("POST", "/api/v1/auth/mfa/enroll", {}),
    );

    expect(response.status).toBe(429);
  });

  it("confirms enrollment and returns recovery codes once", async () => {
    const response = await CONFIRM(
      makeRequest("POST", "/api/v1/auth/mfa/confirm", {
        code: "123456",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      enabled: true,
      recoveryCodes: ["AAAA-BBBB-CCCC-DDDD"],
    });

    expect(mocks.confirmMfaEnrollment).toHaveBeenCalledWith({
      environmentId: ENVIRONMENT_ID,
      userId: USER_ID,
      code: "123456",
    });
  });

  it("rejects malformed authenticator codes", async () => {
    const response = await CONFIRM(
      makeRequest("POST", "/api/v1/auth/mfa/confirm", {
        code: "12AB",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.confirmMfaEnrollment).not.toHaveBeenCalled();
  });

  it("rejects unexpected fields in confirmation requests", async () => {
    const response = await CONFIRM(
      makeRequest("POST", "/api/v1/auth/mfa/confirm", {
        code: "123456",
        userId: "another-user",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.confirmMfaEnrollment).not.toHaveBeenCalled();
  });
});
