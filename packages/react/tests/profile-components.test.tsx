import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { KnockClient, type KnockUser } from "../src/client";
import { useAuth } from "../src/provider";
import { UserAvatar, UserProfile } from "../src";

vi.mock("../src/provider", () => ({
  useAuth: vi.fn(),
}));

const user: KnockUser = {
  id: "user_123",
  firstName: "Ada",
  lastName: "Lovelace",
  username: "ada",
  imageUrl: null,
  email: "ada@example.com",
};

const client = new KnockClient({
  baseUrl: "https://auth.example.com",
  environmentId: "env_test",
  redirectUri: "https://app.example.com/auth/callback",
});

beforeEach(() => {
  vi.mocked(useAuth).mockReturnValue({
    client,
    isLoaded: true,
    isSignedIn: true,
    user,
    session: {
      userId: user.id,
      expiresAt: Date.now() + 60_000,
      scopes: ["profile:read", "email:read"],
    },
    error: null,
    signIn: async () => {},
    signUp: async () => {},
    signOut: async () => {},
    refresh: async () => null,
    getAccessToken: async () => null,
  });
});

describe("@knock/react profile components", () => {
  it("renders accessible initials when the user has no image", () => {
    const markup = renderToStaticMarkup(<UserAvatar />);

    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-label="Ada Lovelace avatar"');
    expect(markup).toContain(">AL</span>");
  });

  it("renders the signed-in profile and can omit email", () => {
    const markup = renderToStaticMarkup(<UserProfile showEmail={false} />);

    expect(markup).toContain('aria-label="Signed-in user profile"');
    expect(markup).toContain("Ada Lovelace");
    expect(markup).toContain("@ada");
    expect(markup).not.toContain("ada@example.com");
  });
});
