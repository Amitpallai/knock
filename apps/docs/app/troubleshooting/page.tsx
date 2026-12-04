import Link from "next/link";

const issues = [
  [
    "redirect_uri mismatch",
    "Register the exact HTTPS callback URL, including path and trailing-slash behavior. Check the environment ID and redirect URI supplied by the SDK.",
  ],
  [
    "invalid state or PKCE",
    "Start a new sign-in attempt in the same browser session. Do not reuse authorization codes or state values; confirm cookies and callback routing are preserved.",
  ],
  [
    "missing profile fields",
    "Request the required scopes and check that the token has not expired. Server-side profile requests require profile:read; email fields require email:read.",
  ],
  [
    "cookie not set",
    "Use HTTPS outside localhost, configure a stable server-only cookie secret, and verify the callback uses the same host and cookie policy as the app.",
  ],
  [
    "OIDC or SAML sign-in rejected",
    "Check connection enablement, issuer/entity ID, callback URL, certificate or client secret, verified domain, and the organization’s SSO enforcement setting.",
  ],
  [
    "SCIM unauthorized",
    "Use the token for the exact organization base URL, check expiration/revocation, and ensure the token was copied completely.",
  ],
  [
    "webhook repeatedly fails",
    "Inspect redacted delivery history, validate DNS/TLS and receiver response status, then retry after fixing the receiver. Verify signatures over the raw body.",
  ],
  [
    "worker not detected",
    "Check DATABASE_URL and REDIS_URL, run the worker process under a supervisor, and verify Redis connectivity and the worker lease.",
  ],
];

export default function TroubleshootingPage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">Support</p>
      <h1>Troubleshooting</h1>
      <div className="docs-reference-list">
        {issues.map(([title, detail]) => (
          <section key={title}>
            <h2>{title}</h2>
            <p>{detail}</p>
          </section>
        ))}
      </div>
      <p>
        When escalating, include a request ID, environment type, timestamp, and
        sanitized error code. Never send passwords, bearer tokens, cookies,
        signing secrets, or full authentication payloads.
      </p>
      <p>
        See <Link href="/production">production readiness</Link> for operational
        recovery checks and <Link href="/playground">API playground</Link> to
        test a public JWKS endpoint.
      </p>
    </main>
  );
}
