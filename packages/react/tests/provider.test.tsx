import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  KnockProvider,
  SignedIn,
  SignedOut,
  useAuth,
  useSession,
  useUser,
} from "../src";

function HookProbe() {
  const auth = useAuth();
  const user = useUser();
  const session = useSession();

  return createElement("div", {
    "data-loaded": String(auth.isLoaded),
    "data-signed-in": String(auth.isSignedIn),
    "data-user-loaded": String(user.isLoaded),
    "data-session-loaded": String(session.isLoaded),
  });
}

const options = {
  baseUrl: "http://localhost:3000",
  environmentId: "env_test",
  redirectUri: "http://localhost:4000/api/auth/callback",
};

describe("KnockProvider", () => {
  it("provides auth hooks to descendants", () => {
    const html = renderToStaticMarkup(
      createElement(KnockProvider, {
        ...options,
        children: createElement(HookProbe),
      }),
    );

    expect(html).toContain('data-loaded="false"');
    expect(html).toContain('data-signed-in="false"');
    expect(html).toContain('data-user-loaded="false"');
    expect(html).toContain('data-session-loaded="false"');
  });

  it("throws when useAuth is outside the provider", () => {
    expect(() => renderToStaticMarkup(createElement(HookProbe)))
      .toThrow(/KnockProvider/);
  });

  it("hides signed-in and signed-out content before initialization", () => {
    const children = createElement(
      "div",
      null,
      createElement(SignedIn, null, "PRIVATE CONTENT"),
      createElement(SignedOut, null, "SIGNED OUT CONTENT"),
    );

    const html = renderToStaticMarkup(
      createElement(KnockProvider, {
        ...options,
        children,
      }),
    );

    expect(html).not.toContain("PRIVATE CONTENT");
    expect(html).not.toContain("SIGNED OUT CONTENT");
  });
});