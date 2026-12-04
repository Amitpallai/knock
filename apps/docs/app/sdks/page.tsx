import Link from "next/link";

export default function SdkGuidesPage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">SDK guides</p>
      <h1>Choose an integration</h1>

      <h2>React</h2>
      <p>
        Install <code>@knock/react</code>, wrap the application with
        <code> KnockProvider</code>, and configure the Knock base URL,
        environment ID, exact redirect URI, and minimum required scopes. Tokens
        default to memory storage. Use the accessible components and callbacks
        to connect account, MFA, passkey, and organization workflows.
      </p>
      <pre>
        <code>{`import { KnockProvider, SignInButton, useUser } from "@knock/react";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <KnockProvider
      baseUrl={process.env.NEXT_PUBLIC_Knock_URL!}
      environmentId={process.env.NEXT_PUBLIC_Knock_ENVIRONMENT_ID!}
      redirectUri="https://app.example.com/auth/callback"
      scopes={["profile:read"]}
    >
      {children}
    </KnockProvider>
  );
}

function AccountActions() {
  const { user } = useUser();
  return user ? <p>Welcome, {user.firstName}</p> : <SignInButton />;
}`}</code>
      </pre>
      <p>
        See the <Link href="/quick-start">quick start</Link> and the{" "}
        <a href="https://www.npmjs.com/package/@knock/react">
          @knock/react package
        </a>{" "}
        README for components, labels, and provider options.
      </p>

      <h2>Next.js</h2>
      <p>
        Keep the SDK instance in a server-only module. Add the package route
        handlers for sign-in, sign-up, callback, refresh, and sign-out. Verify
        sessions in server components and server actions; do not make a client
        role check an authorization boundary.
      </p>
      <pre>
        <code>{`import { createKnockNextjs } from "@knock/nextjs";

export const Knock = createKnockNextjs({
  baseUrl: process.env.Knock_BASE_URL!,
  environmentId: process.env.Knock_ENVIRONMENT_ID!,
  redirectUri: process.env.Knock_REDIRECT_URI!,
  cookieSecret: process.env.Knock_COOKIE_SECRET!,
  scopes: ["profile:read"],
});`}</code>
      </pre>
      <p>
        Read the{" "}
        <a href="https://www.npmjs.com/package/@knock/nextjs">
          @knock/nextjs package guide
        </a>{" "}
        for route setup, server auth, and cookie behavior.
      </p>

      <h2>Node.js</h2>
      <p>
        Use <code>@knock/node</code> in API middleware to verify bearer
        tokens against the environment JWKS and then retrieve the scoped user
        profile. Return an authorization error for invalid tokens; never trust
        decoded claims before signature verification.
      </p>
      <pre>
        <code>{`import { createKnockNode } from "@knock/node";

const Knock = createKnockNode({
  baseUrl: process.env.Knock_BASE_URL!,
  environmentId: process.env.Knock_ENVIRONMENT_ID!,
});

const claims = await Knock.verifyAccessToken(bearerToken);
if (!claims) throw new Error("Unauthorized");
const user = await Knock.getUser(bearerToken);`}</code>
      </pre>
      <p>
        See the{" "}
        <a href="https://www.npmjs.com/package/@knock/node">
          @knock/node package guide
        </a>{" "}
        for token and profile APIs.
      </p>

      <h2>Python and Go</h2>
      <p>
        Official Python and Go SDK packages are not currently published. These
        languages can integrate through OAuth 2.0 Authorization Code with PKCE
        and validate RS256 access tokens using the environment JWKS endpoint.
        Pin the issuer and audience to the values configured for your
        environment, validate expiry, and request only the scopes required by
        the service. Do not copy tokens into logs or browser storage.
      </p>
      <p>
        Use the <Link href="/playground">API playground</Link> to inspect a
        public JWKS response and confirm the configured base URL and
        environment.
      </p>
    </main>
  );
}
