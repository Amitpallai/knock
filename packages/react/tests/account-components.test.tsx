import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CreateOrganization,
  EmailVerification,
  MFASetup,
  PasskeyManager,
  PasswordReset,
  Protect,
  SessionManager,
  OrganizationSwitcher,
} from "../src";

describe("@knock/react account components", () => {
  it("supports role and permission gates with a caller-provided fallback", () => {
    const markup = renderToStaticMarkup(
      <>
        <Protect role="ADMIN" roles={["ADMIN", "OWNER"]}>
          <span>admin content</span>
        </Protect>
        <Protect
          role="MEMBER"
          roles={["ADMIN"]}
          fallback={<span>restricted</span>}
        >
          <span>secret</span>
        </Protect>
        <Protect
          permission="users.manage"
          userPermissions={["users.read"]}
          labels={{ accessDenied: "Accès refusé" }}
        >
          <span>permission gated</span>
        </Protect>
      </>,
    );

    expect(markup).toContain("admin content");
    expect(markup).toContain("restricted");
    expect(markup).toContain("Accès refusé");
    expect(markup).not.toContain("secret");
    expect(markup).not.toContain("permission gated");
  });

  it("renders accessible names and localized labels for forms", () => {
    const markup = renderToStaticMarkup(
      <>
        <CreateOrganization
          onCreate={() => {}}
          labels={{ createOrganization: "Créer une organisation" }}
        />
        <MFASetup enabled onEnable={() => {}} onDisable={() => {}} />
        <EmailVerification email="ada@example.com" onResend={() => {}} />
        <PasswordReset onRequestReset={() => {}} />
        <OrganizationSwitcher
          organizations={[]}
          activeOrganizationId={null}
          onOrganizationChange={() => {}}
          labels={{ activeOrganization: "Organisation active", personalAccount: "Compte personnel" }}
        />
      </>,
    );

    expect(markup).toContain('aria-label="Créer une organisation"');
    expect(markup).toContain("Authenticator code");
    expect(markup).toContain('type="email"');
    expect(markup).toContain("Send password reset link");
    expect(markup).toContain("Organisation active");
    expect(markup).toContain("Compte personnel");
  });

  it("renders session and passkey controls with accessible names", () => {
    const markup = renderToStaticMarkup(
      <>
        <PasskeyManager
          passkeys={[{ id: "pk_1", name: "Laptop" }]}
          onAdd={() => {}}
          onRemove={() => {}}
        />
        <SessionManager
          sessions={[
            {
              id: "s_1",
              createdAt: "2026-01-01T00:00:00.000Z",
              expiresAt: "2026-01-02T00:00:00.000Z",
              current: true,
            },
            {
              id: "s_2",
              createdAt: "2026-01-01T00:00:00.000Z",
              expiresAt: "2026-01-02T00:00:00.000Z",
              device: "Phone",
            },
          ]}
          onRevoke={() => {}}
        />
      </>,
    );

    expect(markup).toContain('aria-label="Passkeys"');
    expect(markup).toContain('aria-label="Remove Laptop"');
    expect(markup).toContain("Current session");
    expect(markup).toContain("Phone");
  });
});
