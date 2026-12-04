import Link from "next/link";
import { getKnockConfig } from "@/lib/knock";
import ReactDemoClient from "./react-demo-client";

export const dynamic = "force-dynamic";

export default function ReactDemoPage() {
  const config = getKnockConfig();
  const redirectUri = new URL("/react-demo", config.redirectUri).toString();

  return (
    <main className="demo-shell">
      <div className="demo-topline">
        <Link className="brand" href="/">
          <span className="brand-mark">A</span>
          Knock
        </Link>
        <Link className="demo-back" href="/">← Back to playground</Link>
      </div>

      <section className="demo-panel">
        <div className="eyebrow">React SDK · Live demo</div>
        <h1>Authentication, inside your React app.</h1>
        <p className="muted">
          Test the Knock React SDK against your development environment.
          Sign in, create an account, inspect your user profile, and manage
          your session.
        </p>

        <ReactDemoClient
          config={{
            baseUrl: config.baseUrl,
            environmentId: config.environmentId,
            redirectUri,
            scopes: config.scopes,
          }}
        />

        <p className="footnote">
          OAuth authorization code flow · PKCE S256 · In-memory token storage
        </p>
      </section>
    </main>
  );
}
