import Link from "next/link";

export default function EnterpriseGuidePage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">Enterprise identity</p>
      <h1>OIDC, SAML, and SCIM</h1>

      <h2>OIDC and SAML setup</h2>
      <ol>
        <li>
          Create or select the customer organization in the target environment.
        </li>
        <li>
          Configure an OIDC or SAML connection using the identity-provider
          metadata.
        </li>
        <li>
          Verify the organization domain by publishing the TXT record shown in
          settings.
        </li>
        <li>Test sign-in with a non-admin account before enforcing SSO.</li>
        <li>
          Enable enforcement only after a recovery administrator and tested
          connection are available.
        </li>
      </ol>
      <p>
        The service-provider metadata endpoint is{" "}
        <code>
          /api/v1/public/organizations/{"{organizationId}"}/sso/saml/metadata
        </code>
        . SAML callback: <code>/api/v1/oauth/sso/saml/callback</code>. OIDC
        callback: <code>/api/v1/oauth/sso/oidc/callback</code>. Configure the
        identity provider with the exact entity ID, audience, and assertion
        consumer URL returned by the organization configuration.
      </p>
      <p>
        Keep <code>Knock_SSO_ENCRYPTION_KEY</code> stable and secret. It
        encrypts SSO client secrets at rest; rotate only through a planned
        reconfiguration procedure. The{" "}
        <Link href="/production">production guide</Link> covers key handling.
      </p>

      <h2>SCIM provisioning</h2>
      <p>
        Create an organization-scoped SCIM token in organization settings and
        copy it once into the identity provider. The base URL is{" "}
        <code>/api/scim/v2/organizations/{"{organizationId}"}</code>, with
        <code> Users</code> and <code>Groups</code> resources. Use HTTPS,
        least-privilege token storage, and rotate or revoke the token if it is
        exposed.
      </p>
      <ul>
        <li>
          Test user create, update, disable, and group membership provisioning.
        </li>
        <li>
          Keep the SCIM token out of client code, logs, and support tickets.
        </li>
        <li>
          Confirm that deprovisioning disables access and that sessions follow
          your organization policy.
        </li>
        <li>
          Review audit events after changes and retain identity-provider logs.
        </li>
      </ul>

      <h2>Recovery and enforcement</h2>
      <p>
        Verify domains before enabling automatic membership. Set invitation,
        verified-email, MFA, and session policies to match the organization’s
        threat model. Maintain a documented break-glass path that does not
        depend on the identity provider being available.
      </p>
    </main>
  );
}
