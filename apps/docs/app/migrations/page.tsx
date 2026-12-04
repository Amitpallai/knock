import Link from "next/link";

export default function MigrationGuidePage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">Migration</p>
      <h1>Move from another identity provider</h1>
      <p>
        These are provider-neutral migration steps for teams moving from Clerk
        or Auth0. They are not automated importers. Verify each provider’s
        export format and contractual requirements before transferring data.
      </p>

      <h2>Plan the cutover</h2>
      <ol>
        <li>
          Inventory applications, environments, redirect URIs, organizations,
          roles, and active authentication methods.
        </li>
        <li>
          Map user attributes and organization memberships to Knock fields;
          preserve stable external IDs in your own migration ledger.
        </li>
        <li>
          Decide whether passwords can be securely imported. If hashes are
          incompatible, require a verified password reset rather than exporting
          plaintext.
        </li>
        <li>
          Configure social providers, email delivery, MFA, passkeys, SSO, and
          webhook consumers in a non-production environment.
        </li>
        <li>
          Run a small user cohort through sign-up, sign-in, recovery, MFA, and
          account deletion before scheduling the broader cutover.
        </li>
      </ol>

      <h2>Cutover and rollback</h2>
      <ul>
        <li>
          Keep the old provider available during a defined transition window.
        </li>
        <li>
          Use an application-controlled routing flag to choose the
          authentication provider; do not redirect based on untrusted client
          parameters.
        </li>
        <li>
          Reconcile user counts, verified emails, organization memberships, and
          disabled accounts before switching traffic.
        </li>
        <li>
          Define a rollback trigger and restore the old route without
          duplicating accounts or weakening session checks.
        </li>
        <li>
          Revoke old credentials and delete temporary exports only after the
          migration has been verified and retention obligations are met.
        </li>
      </ul>
      <p>
        Knock does not currently provide Clerk or Auth0 data import tools.
        For enterprise identity, use the{" "}
        <Link href="/enterprise">OIDC, SAML, and SCIM guide</Link> where the
        existing provider can remain the source of identity during transition.
      </p>
    </main>
  );
}
