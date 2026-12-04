import Link from "next/link";

export default function OAuthGuidePage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">OAuth 2.0</p>
      <h1>Hosted sign-in with Authorization Code and PKCE</h1>
      <ol>
        <li>
          Create an application environment and register an exact HTTPS redirect
          URI.
        </li>
        <li>
          Use the React, Next.js, or Node SDK with the environment ID and
          least-privilege scopes.
        </li>
        <li>
          Begin a new authorization request for each attempt; the SDK generates
          state and an S256 PKCE verifier.
        </li>
        <li>
          Complete sign-in on the hosted Knock page and return to the
          registered callback.
        </li>
        <li>
          Exchange the authorization code using the original verifier and
          validate the resulting token server-side.
        </li>
      </ol>
      <p>
        Treat authorization codes, state values, refresh tokens, and session
        cookies as secrets. Do not put credentials in URLs, log callback query
        strings, reuse state, or accept tokens without signature, issuer,
        audience, expiry, and scope validation.
      </p>
      <h2>Redirect and scope checks</h2>
      <p>
        Register only callbacks controlled by your application. Use exact URI
        matching and HTTPS in production. Request only the scopes required by
        the feature; profile and email access are separate grants.
      </p>
      <p>
        Continue with the <Link href="/sdks">SDK guides</Link>, or test a public
        JWKS response in the <Link href="/playground">API playground</Link>.
      </p>
    </main>
  );
}
