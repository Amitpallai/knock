import Link from "next/link";

const areas = [
  {
    title: "React SDK",
    body: "Provider, auth hooks, hosted sign-in/sign-up, user controls, and organization components.",
  },
  {
    title: "Next.js SDK",
    body: "Server-side session verification, OAuth route handlers, and HttpOnly cookie integration.",
  },
  {
    title: "OAuth and authentication APIs",
    body: "Sign-in, sign-up, token, consent, session, MFA, passkey, and account-security endpoints.",
  },
  {
    title: "Organizations, SSO, and SCIM",
    body: "Organization membership and invitations, custom roles, security policies, SSO domains, and SCIM provisioning.",
  },
  {
    title: "Webhooks",
    body: "Signed event delivery, endpoint management, delivery history, retries, replay, and health operations.",
  },
];

export default function ReferencePage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">Reference</p>
      <h1>SDKs and API areas</h1>
      <p>
        Knock exposes versioned JSON APIs under <code>/api/v1</code>. Access
        is scoped to an environment; platform management routes also require
        workspace permissions. Always use server-side authorization checks for
        privileged operations.
      </p>
      <p>
        <Link href="/api-reference">
          Browse the complete public endpoint and method index.
        </Link>
      </p>
      <div className="docs-reference-list">
        {areas.map((area) => (
          <section key={area.title}>
            <h2>{area.title}</h2>
            <p>{area.body}</p>
          </section>
        ))}
      </div>
      <h2>SDK availability</h2>
      <p>
        The JavaScript, React, and Next.js SDK packages are present in this
        repository. Native Android, iOS, React Native, Flutter, Python, Go, and
        Ruby packages are not currently published here.
      </p>
    </main>
  );
}
