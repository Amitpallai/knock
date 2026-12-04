import Link from "next/link";
import { cookies } from "next/headers";

import {
  getAccessCookieName,
  getVerifier,
} from "@/lib/knock";

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ error?: string }>;
};

export default async function HomePage({ searchParams }: Props) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const token = cookieStore.get(getAccessCookieName())?.value;

  let signedIn = false;

  if (token) {
    try {
      const verifier = getVerifier();
      signedIn = Boolean(await verifier.verifyAccessToken(token));
    } catch {
      signedIn = false;
    }
  }

  return (
    <div className="site-shell">
      <header className="topbar">
        <Link className="brand" href="/">
          <span className="brand-mark">A</span>
          <span>Knock</span>
        </Link>

        <nav className="nav-links" aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#sdks">SDK demos</a>
          <Link className="nav-cta" href={signedIn ? "/dashboard" : "/api/auth/sign-in"}>
            {signedIn ? "Open dashboard" : "Get started"}
            <span aria-hidden="true">↗</span>
          </Link>
        </nav>
      </header>

      <main>
        <section className="hero">
          <div className="eyebrow">
            <span className="status-dot" />
            Developer playground
          </div>

          <h1>
            Authentication built for
            <br />
            <span className="gradient-text">your next great app.</span>
          </h1>

          <p className="hero-copy">
            Explore Knock in a real application. Test hosted sign-in,
            sign-up, OAuth, protected routes, user profiles, and session
            management using the Knock SDKs.
          </p>

          {params.error ? (
            <p className="error" role="alert">{params.error}</p>
          ) : null}

          <div className="hero-actions">
            {signedIn ? (
              <Link className="button" href="/dashboard">
                Open your dashboard <span aria-hidden="true">→</span>
              </Link>
            ) : (
              <a className="button" href="/api/auth/sign-in">
                Try Knock <span aria-hidden="true">→</span>
              </a>
            )}
            <Link className="button button-secondary" href="/react-demo">
              Explore React SDK
            </Link>
          </div>

          <p className="hero-note">
            {signedIn
              ? "Your Next.js demo session is authenticated."
              : "A live integration playground · Runs locally on port 4000"}
          </p>
        </section>

        <section className="preview-window" aria-label="Demo preview">
          <div className="preview-inner">
            <div className="preview-bar">
              <span className="window-dot" />
              <span className="window-dot" />
              <span className="window-dot" />
              <span style={{ marginLeft: 8 }}>knock-demo / dashboard</span>
            </div>
            <div className="preview-content">
              <div className="preview-card">
                <span className="preview-label">Authentication</span>
                <div className="preview-title">One identity. Your app.</div>
                <div className="preview-sub">
                  Hosted authentication with OAuth 2.0 and PKCE.
                </div>
                <div className="preview-line" />
                <div className="preview-line short" />
                <span className="preview-pill">● Secure OAuth flow</span>
              </div>
              <div className="preview-card">
                <span className="preview-label">Session status</span>
                <div className="preview-title">You're in control.</div>
                <div className="preview-sub">
                  Inspect the current user, granted scopes, and token expiry.
                </div>
                <div className="preview-line" />
                <div className="preview-line short" />
                <span className="preview-pill">● Session management</span>
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="sdks">
          <div className="section-heading">
            <div className="eyebrow">Explore the SDKs</div>
            <h2>Choose how you want to integrate.</h2>
            <p>
              Both demos connect to your Knock environment. Sign in with
              a test account and explore the real authentication flow.
            </p>
          </div>

          <div className="demo-grid">
            <Link className="demo-card" href="/api/auth/sign-in">
              <span className="demo-icon">⌘</span>
              <h3>Next.js SDK</h3>
              <p>
                Server-side session verification, protected routes,
                current-user retrieval, secure cookies, and session refresh.
              </p>
              <span className="card-link">Try server-side authentication ↗</span>
            </Link>

            <Link className="demo-card" href="/react-demo">
              <span className="demo-icon">⚛</span>
              <h3>React SDK</h3>
              <p>
                KnockProvider, useAuth, useUser, useSession, sign-in,
                sign-up, sign-out, and automatic token refresh.
              </p>
              <span className="card-link">Try the React integration ↗</span>
            </Link>
          </div>
        </section>

        <section className="section" id="features">
          <div className="section-heading">
            <div className="eyebrow">Built into this demo</div>
            <h2>Test the complete auth experience.</h2>
            <p>
              A practical integration reference, connected to your own
              Knock development environment.
            </p>
          </div>

          <div className="feature-row">
            <div className="feature">
              <strong>Hosted authentication</strong>
              <span>Try the hosted sign-in and sign-up experience with OAuth PKCE.</span>
            </div>
            <div className="feature">
              <strong>Protected pages</strong>
              <span>Verify access tokens and protect server-rendered dashboard routes.</span>
            </div>
            <div className="feature">
              <strong>Session controls</strong>
              <span>Inspect session metadata, refresh sessions, and revoke access on sign-out.</span>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <span>© {new Date().getFullYear()} Knock · Developer Playground</span>
        <span>Built to help you integrate with confidence.</span>
      </footer>
    </div>
  );
}
