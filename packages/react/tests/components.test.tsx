import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { KnockProvider, SignIn, SignUp } from "../src";

function render(component: React.ReactNode) {
  return renderToStaticMarkup(
    <KnockProvider
      baseUrl="https://auth.example.com"
      environmentId="env_test"
      redirectUri="https://app.example.com/auth/callback"
    >
      {component}
    </KnockProvider>,
  );
}

describe("@knock/react auth components", () => {
  it("renders a hosted sign-in entry card with an accessible heading", () => {
    const markup = render(<SignIn redirectUrl="/dashboard" />);

    expect(markup).toContain("<h1");
    expect(markup).toContain("Sign in");
    expect(markup).toContain("Continue to sign in");
    expect(markup).toContain("Create account");
    expect(markup).toContain("knock-auth__card");
  });

  it("renders a hosted sign-up entry card with caller-provided copy", () => {
    const markup = render(
      <SignUp
        title="Join Acme"
        description="Create an account to continue."
        primaryActionLabel="Continue"
      />,
    );

    expect(markup).toContain("Join Acme");
    expect(markup).toContain("Create an account to continue.");
    expect(markup).toContain("Continue");
    expect(markup).toContain("Already have an account?");
  });
});
