import Link from "next/link";
import ApiPlayground from "./api-playground";

export default function ApiPlaygroundPage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">Interactive API playground</p>
      <h1>Inspect an environment JWKS</h1>
      <p>
        This read-only playground calls the public JWKS endpoint from your
        browser. Requests are not proxied, recorded, or stored by the
        documentation site. Use an HTTPS Knock API origin and a
        non-production environment for testing.
      </p>
      <ApiPlayground />
      <p>
        For authenticated APIs, use the SDK guides and keep bearer tokens in
        server-side tools. The browser playground intentionally does not accept
        or retain access tokens.
      </p>
    </main>
  );
}
