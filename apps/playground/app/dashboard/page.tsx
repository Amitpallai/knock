import Link from "next/link";
import { getKnockSdk } from "@/lib/knock";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const Knock = getKnockSdk();

  const session = await Knock.protect();
  const user = await Knock.currentUser();

  const fullName = [user?.firstName, user?.lastName]
    .filter(Boolean)
    .join(" ");

  return (
    <main className="shell">
      <section className="panel">
        <div className="actions">
          <Link href="/">← Back to playground</Link>
          <span className="eyebrow">NEXT.JS SDK DEMO</span>
        </div>

        <p className="eyebrow">Knock / PROTECTED ROUTE</p>
        <h1>Welcome{fullName ? `, ${fullName}` : " back"}.</h1>
        <p className="muted">
          Your application is authenticated with Knock. This page is
          protected on the server using the Next.js SDK.
        </p>

        <div className="details">
          <div>
            <span>Authentication status</span>
            <code>Authenticated</code>
          </div>
          <div>
            <span>User ID</span>
            <code>{session.userId}</code>
          </div>
          <div>
            <span>Session ID</span>
            <code>{session.sessionId}</code>
          </div>
          <div>
            <span>Granted scopes</span>
            <code>{session.scopes.join(" ") || "No optional scopes"}</code>
          </div>
          <div>
            <span>Token expires</span>
            <code>{session.expiresAt.toLocaleString()}</code>
          </div>
          {user && (
            <>
              <div>
                <span>Name</span>
                <code>{fullName || "Not provided"}</code>
              </div>
              <div>
                <span>Username</span>
                <code>{user.username ?? "Not set"}</code>
              </div>
              <div>
                <span>Email</span>
                <code>{user.email ?? "Not granted"}</code>
              </div>
              {user.email !== undefined && (
                <div>
                  <span>Email verified</span>
                  <code>{user.emailVerified ? "Yes" : "No"}</code>
                </div>
              )}
            </>
          )}
        </div>

        <div className="actions">
          <form action="/api/auth/refresh" method="post">
            <button type="submit">Refresh session</button>
          </form>
          <form action="/api/auth/sign-out" method="post">
            <button type="submit">Sign out</button>
          </form>
        </div>

        <p className="muted">
          Powered by <strong>Knock</strong> · Next.js server-side
          authentication
        </p>
      </section>
    </main>
  );
}
