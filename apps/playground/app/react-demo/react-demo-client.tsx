"use client";

import { useState } from "react";
import {
  KnockProvider,
  useAuth,
  useUser,
  useSession,
} from "@knock/react";
import type { KnockScope } from "@knock/react";

interface DemoConfig {
  baseUrl: string;
  environmentId: string;
  redirectUri: string;
  scopes: KnockScope[];
}

function DemoPanel() {
  const auth = useAuth();
  const userState = useUser();
  const sessionState = useSession();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMessage("");

    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Authentication failed.",
      );
    } finally {
      setBusy(false);
    }
  };

  const signIn = () => run(() => auth.signIn());
  const signUp = () => run(() => auth.signUp());

  const refreshSession = () => run(async () => {
    const token = await auth.refresh();
    setMessage(
      token
        ? "Your access token was refreshed successfully."
        : "No refreshable session was found.",
    );
  });

  const signOut = () => run(async () => {
    await auth.signOut();
    setMessage("You have signed out successfully.");
  });

  if (!auth.isLoaded) {
    return (
      <div className="details">
        <div>
          <span>Connection</span>
          <code>Initializing Knock SDK…</code>
        </div>
      </div>
    );
  }

  if (!auth.isSignedIn) {
    return (
      <div>
        <div className="details">
          <div>
            <span>Authentication status</span>
            <code>Signed out</code>
          </div>
          <div>
            <span>SDK state</span>
            <code>Ready</code>
          </div>
        </div>

        <div className="actions">
          <button disabled={busy} onClick={() => void signIn()}>
            {busy ? "Please wait…" : "Sign in"}
          </button>
          <button
            className="button button-secondary"
            disabled={busy}
            onClick={() => void signUp()}
          >
            Create account
          </button>
        </div>

        <p className="muted">
          You'll be redirected to your Knock hosted authentication page.
        </p>
      </div>
    );
  }

  const user = userState.user;
  const session = sessionState.session;
  const displayName =
    [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
    user?.username ||
    "Authenticated user";

  return (
    <div>
      <div className="details">
        <div>
          <span>Authentication status</span>
          <code className="status-text">● Signed in</code>
        </div>
        <div>
          <span>Display name</span>
          <code>{displayName}</code>
        </div>
        <div>
          <span>User ID</span>
          <code>{user?.id ?? "Unavailable"}</code>
        </div>
        <div>
          <span>Email</span>
          <code>{user?.email ?? "Not granted by current scopes"}</code>
        </div>
        {user?.email !== undefined ? (
          <div>
            <span>Email verification</span>
            <code>{user.emailVerified ? "Verified" : "Not verified"}</code>
          </div>
        ) : null}
        <div>
          <span>Username</span>
          <code>{user?.username ?? "Not set"}</code>
        </div>
        <div>
          <span>Session user ID</span>
          <code>{session?.userId ?? "Unavailable"}</code>
        </div>
        <div>
          <span>Token expiration</span>
          <code>
            {session
              ? new Date(session.expiresAt).toLocaleString()
              : "Unavailable"}
          </code>
        </div>
        <div>
          <span>Granted scopes</span>
          <code>{session?.scopes.join(" ") || "None"}</code>
        </div>
      </div>

      <div className="actions">
        <button disabled={busy} onClick={() => void refreshSession()}>
          Refresh session
        </button>
        <button
          className="button button-secondary"
          disabled={busy}
          onClick={() => void signOut()}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

export default function ReactDemoClient({ config }: { config: DemoConfig }) {
  return (
    <KnockProvider
      baseUrl={config.baseUrl}
      environmentId={config.environmentId}
      redirectUri={config.redirectUri}
      scopes={config.scopes}
      tokenStorage="memory"
      autoRefresh
    >
      <DemoPanel />
    </KnockProvider>
  );
}
