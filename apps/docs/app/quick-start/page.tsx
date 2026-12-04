import Link from "next/link";

export default function QuickStartPage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">Quick start</p>
      <h1>Add Knock to a React application</h1>
      <p>
        Create an application and environment in the Knock dashboard, then
        register the exact redirect URI your application will use.
      </p>

      <h2>1. Install the SDK</h2>
      <pre>
        <code>pnpm add @knock/react</code>
      </pre>

      <h2>2. Add the provider</h2>
      <p>
        Keep the environment identifier in application configuration and use
        the Knock hosted sign-in page for credential collection.
      </p>
      <pre>
        <code>{`"use client";

import { KnockProvider } from "@knock/react";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <KnockProvider
      baseUrl={process.env.NEXT_PUBLIC_Knock_URL!}
      environmentId={process.env.NEXT_PUBLIC_Knock_ENVIRONMENT_ID!}
      redirectUri="https://app.example.com/auth/callback"
      scopes={["profile:read", "email:read"]}
    >
      {children}
    </KnockProvider>
  );
}`}</code>
      </pre>

      <h2>3. Add sign-in and sign-up actions</h2>
      <pre>
        <code>{`import { SignInButton, SignUpButton } from "@knock/react";

export function AuthActions() {
  return (
    <>
      <SignInButton />
      <SignUpButton />
    </>
  );
}`}</code>
      </pre>

      <h2>Next.js server integration</h2>
      <p>
        For server-rendered pages, HttpOnly cookie handling, and OAuth route
        handlers, use the dedicated Next.js package.
      </p>
      <pre>
        <code>pnpm add @knock/nextjs</code>
      </pre>
      <p>
        Configure its base URL, environment ID, callback URL, and cookie secret
        exclusively in server-side environment variables. See the{" "}
        <Link href="/reference">SDK and API reference</Link> for package
        availability and the Next.js SDK guide.
      </p>

      <h2>Local development</h2>
      <p>
        Use HTTPS outside localhost, set exact callback URLs in the dashboard,
        and do not commit secrets. The{" "}
        <Link href="/production">production checklist</Link> covers deployment
        configuration and key handling.
      </p>
    </main>
  );
}
