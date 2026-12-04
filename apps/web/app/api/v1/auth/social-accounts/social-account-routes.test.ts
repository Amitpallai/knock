import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

import { GET as listAccounts } from "./route";
import { POST as startLink } from "./[provider]/start/route";
import { POST as unlinkAccount } from "./unlink/route";

import {
  listLinkedSocialAccounts,
  verifySocialAccountPassword,
  unlinkSocialAccount,
  SocialAccountLinkingError,
  RateLimitExceededError,
} from "@knock/auth-server";

import { authenticateCustomerSession } from "@/lib/authenticated-customer-session";
import { createSocialAccountLinkTransaction } from "@/lib/social-account-link-transactions";
import {
  buildGoogleAuthorizationUrl,
  getSocialOAuthCallbackUrl,
} from "@/lib/social-oauth-providers";
import { buildGitHubAuthorizationUrl } from "@/lib/github-social-oauth";

vi.mock("@knock/auth-server", () => ({
  listLinkedSocialAccounts: vi.fn(),
  verifySocialAccountPassword: vi.fn(),
  unlinkSocialAccount: vi.fn(),
  SocialAccountLinkingError: class SocialAccountLinkingError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.name = "SocialAccountLinkingError";
      this.code = code;
    }
  },
  RateLimitExceededError: class RateLimitExceededError extends Error {
    constructor() {
      super("Rate limited");
      this.name = "RateLimitExceededError";
    }
  },
}));

vi.mock("@/lib/authenticated-customer-session", () => ({
  authenticateCustomerSession: vi.fn(),
}));

vi.mock("@/lib/social-account-link-transactions", () => ({
  createSocialAccountLinkTransaction: vi.fn(),
}));

vi.mock("@/lib/social-oauth-providers", () => ({
  buildGoogleAuthorizationUrl: vi.fn(),
  getSocialOAuthCallbackUrl: vi.fn(),
}));

vi.mock("@/lib/github-social-oauth", () => ({
  buildGitHubAuthorizationUrl: vi.fn(),
}));

const authSuccess = {
  environmentId: "env_test",
  session: {
    id: "session_test",
    userId: "user_test",
  },
};

function request(
  path: string,
  body?: unknown,
  method: "GET" | "POST" = "POST",
) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: {
      origin: "http://localhost",
      ...(method === "POST"
        ? { "content-type": "application/json" }
        : {}),
    },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
}

describe("social account API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(authenticateCustomerSession).mockResolvedValue(
      authSuccess as never,
    );

    vi.mocked(listLinkedSocialAccounts).mockResolvedValue([] as never);
    vi.mocked(verifySocialAccountPassword).mockResolvedValue(undefined);
    vi.mocked(unlinkSocialAccount).mockResolvedValue({
      provider: "google",
    } as never);

    vi.mocked(createSocialAccountLinkTransaction).mockResolvedValue({
      state: "A".repeat(43),
      nonce: "B".repeat(43),
      codeVerifier: "C".repeat(43),
      codeChallenge: "D".repeat(43),
      expiresIn: 600,
    });

    vi.mocked(getSocialOAuthCallbackUrl).mockReturnValue(
      "https://knock.example/api/v1/oauth/social/google/callback",
    );

    vi.mocked(buildGoogleAuthorizationUrl).mockReturnValue(
      "https://accounts.google.com/o/oauth2/v2/auth?state=test",
    );

    vi.mocked(buildGitHubAuthorizationUrl).mockReturnValue(
      "https://github.com/login/oauth/authorize?state=test",
    );
  });

  describe("GET /api/v1/auth/social-accounts", () => {
    it("returns linked accounts for the authenticated customer", async () => {
      vi.mocked(listLinkedSocialAccounts).mockResolvedValue([
        {
          id: "identity_1",
          provider: "google",
          providerEmail: "person@example.com",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      ] as never);

      const response = await listAccounts(
        request("/api/v1/auth/social-accounts", undefined, "GET"),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        accounts: [
          {
            id: "identity_1",
            provider: "google",
            providerEmail: "person@example.com",
          },
        ],
      });

      expect(listLinkedSocialAccounts).toHaveBeenCalledWith({
        environmentId: "env_test",
        userId: "user_test",
      });
      expect(response.headers.get("cache-control")).toBe("no-store");
    });

    it("returns the authentication response without querying accounts", async () => {
      vi.mocked(authenticateCustomerSession).mockResolvedValue({
        response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
      } as never);

      const response = await listAccounts(
        request("/api/v1/auth/social-accounts", undefined, "GET"),
      );

      expect(response.status).toBe(401);
      expect(listLinkedSocialAccounts).not.toHaveBeenCalled();
    });

    it("maps a missing customer account to 404", async () => {
      vi.mocked(listLinkedSocialAccounts).mockRejectedValue(
        new SocialAccountLinkingError("USER_NOT_FOUND", "Account unavailable"),
      );

      const response = await listAccounts(
        request("/api/v1/auth/social-accounts", undefined, "GET"),
      );

      expect(response.status).toBe(404);
    });

    it("returns a generic server error when listing fails unexpectedly", async () => {
      vi.mocked(listLinkedSocialAccounts).mockRejectedValue(
        new Error("database unavailable"),
      );

      const response = await listAccounts(
        request("/api/v1/auth/social-accounts", undefined, "GET"),
      );

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toMatchObject({
        error: "Unable to retrieve linked accounts.",
      });
    });
  });

  describe("POST /api/v1/auth/social-accounts/[provider]/start", () => {
    it("reauthenticates and creates a Google authorization URL", async () => {
      const response = await startLink(
        request("/api/v1/auth/social-accounts/google/start", {
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        authorizationUrl:
          "https://accounts.google.com/o/oauth2/v2/auth?state=test",
        expiresIn: 600,
      });

      expect(verifySocialAccountPassword).toHaveBeenCalledWith({
        environmentId: "env_test",
        userId: "user_test",
        password: "correct-password",
      });

      expect(createSocialAccountLinkTransaction).toHaveBeenCalledWith({
        provider: "google",
        environmentId: "env_test",
        userId: "user_test",
        sessionId: "session_test",
      });
    });

    it("supports GitHub linking", async () => {
      const response = await startLink(
        request("/api/v1/auth/social-accounts/github/start", {
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(200);
      expect(buildGitHubAuthorizationUrl).toHaveBeenCalled();
      expect(createSocialAccountLinkTransaction).toHaveBeenCalledWith(
        expect.objectContaining({ provider: "github" }),
      );
    });

    it("rejects unsupported providers", async () => {
      const response = await startLink(
        request("/api/v1/auth/social-accounts/facebook/start", {
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(404);
      expect(verifySocialAccountPassword).not.toHaveBeenCalled();
    });

    it("rejects a missing password", async () => {
      const response = await startLink(
        request("/api/v1/auth/social-accounts/google/start", {}),
      );

      expect(response.status).toBe(400);
      expect(verifySocialAccountPassword).not.toHaveBeenCalled();
    });

    it("does not create a transaction when password verification fails", async () => {
      vi.mocked(verifySocialAccountPassword).mockRejectedValue(
        new SocialAccountLinkingError("INVALID_PASSWORD", "Invalid password"),
      );

      const response = await startLink(
        request("/api/v1/auth/social-accounts/google/start", {
          password: "wrong-password",
        }),
      );

      expect(response.status).toBe(401);
      expect(createSocialAccountLinkTransaction).not.toHaveBeenCalled();
    });

    it("maps rate limiting to 429", async () => {
      vi.mocked(verifySocialAccountPassword).mockRejectedValue(
        new RateLimitExceededError(5, 60),
      );

      const response = await startLink(
        request("/api/v1/auth/social-accounts/google/start", {
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(429);
      expect(createSocialAccountLinkTransaction).not.toHaveBeenCalled();
    });

    it("fails closed when transaction creation fails", async () => {
      vi.mocked(createSocialAccountLinkTransaction).mockRejectedValue(
        new Error("Redis unavailable"),
      );

      const response = await startLink(
        request("/api/v1/auth/social-accounts/google/start", {
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(503);
    });
  });

  describe("POST /api/v1/auth/social-accounts/unlink", () => {
    it("unlinks a Google account after password confirmation", async () => {
      const response = await unlinkAccount(
        request("/api/v1/auth/social-accounts/unlink", {
          provider: "google",
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        success: true,
        provider: "google",
      });

      expect(unlinkSocialAccount).toHaveBeenCalledWith({
        environmentId: "env_test",
        userId: "user_test",
        provider: "google",
        password: "correct-password",
      });
    });

    it("rejects an unsupported provider", async () => {
      const response = await unlinkAccount(
        request("/api/v1/auth/social-accounts/unlink", {
          provider: "facebook",
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(400);
      expect(unlinkSocialAccount).not.toHaveBeenCalled();
    });

    it("rejects a missing password", async () => {
      const response = await unlinkAccount(
        request("/api/v1/auth/social-accounts/unlink", {
          provider: "google",
        }),
      );

      expect(response.status).toBe(400);
      expect(unlinkSocialAccount).not.toHaveBeenCalled();
    });

    it("maps an invalid password to 401", async () => {
      vi.mocked(unlinkSocialAccount).mockRejectedValue(
        new SocialAccountLinkingError("INVALID_PASSWORD", "Invalid password"),
      );

      const response = await unlinkAccount(
        request("/api/v1/auth/social-accounts/unlink", {
          provider: "google",
          password: "wrong-password",
        }),
      );

      expect(response.status).toBe(401);
    });

    it("prevents removing the last sign-in method", async () => {
      vi.mocked(unlinkSocialAccount).mockRejectedValue(
        new SocialAccountLinkingError(
          "LAST_SIGN_IN_METHOD",
          "Cannot remove the last sign-in method",
        ),
      );

      const response = await unlinkAccount(
        request("/api/v1/auth/social-accounts/unlink", {
          provider: "google",
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(409);
    });

    it("maps rate limiting to 429", async () => {
      vi.mocked(unlinkSocialAccount).mockRejectedValue(
        new RateLimitExceededError(5, 60),
      );

      const response = await unlinkAccount(
        request("/api/v1/auth/social-accounts/unlink", {
          provider: "google",
          password: "correct-password",
        }),
      );

      expect(response.status).toBe(429);
    });
  });
});