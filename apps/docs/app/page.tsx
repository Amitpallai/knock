import Link from "next/link";
import styles from "./page.module.css";

const guides = [
  {
    href: "/quick-start",
    title: "Quick start",
    description:
      "Create an environment, install the React SDK, and add hosted sign-in to your application.",
  },
  {
    href: "/reference",
    title: "SDK and API reference",
    description:
      "Explore React and Next.js integration, OAuth flows, organization APIs, SCIM, and webhooks.",
  },
  {
    href: "/api-reference",
    title: "HTTP API reference",
    description:
      "Browse every public HTTP route and supported method from the current API implementation.",
  },
  {
    href: "/production",
    title: "Production readiness",
    description:
      "Review deployment configuration, secret handling, operational checks, and recovery planning.",
  },
  {
    href: "/sdks",
    title: "SDK guides",
    description:
      "Integrate React, Next.js, and Node.js; review Python and Go token-validation recipes.",
  },
  {
    href: "/oauth",
    title: "OAuth integration",
    description:
      "Configure Authorization Code with PKCE, callback URLs, and least-privilege scopes.",
  },
  {
    href: "/enterprise",
    title: "SSO and provisioning",
    description:
      "Configure OIDC, SAML, verified domains, and SCIM provisioning safely.",
  },
  {
    href: "/webhooks",
    title: "Webhook operations",
    description:
      "Verify signatures, handle retries, and operate delivery dead letters.",
  },
  {
    href: "/migrations",
    title: "Migration guide",
    description:
      "Plan a safe user, organization, and application migration from another provider.",
  },
  {
    href: "/troubleshooting",
    title: "Troubleshooting",
    description:
      "Resolve common OAuth, cookie, SSO, SCIM, and webhook failures.",
  },
  {
    href: "/playground",
    title: "API playground",
    description:
      "Inspect your public environment JWKS endpoint with a browser-based request.",
  },
];

export default function Home() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/">
          Knock
        </Link>
        <nav aria-label="Documentation">
          <Link href="/quick-start">Quick start</Link>
          <Link href="/reference">Reference</Link>
          <Link href="/api-reference">API routes</Link>
          <Link href="/production">Production</Link>
          <Link href="/playground">API playground</Link>
        </nav>
      </header>

      <section className={styles.hero}>
        <p className={styles.eyebrow}>Developer documentation</p>
        <h1>Identity infrastructure for your product.</h1>
        <p className={styles.lede}>
          Integrate Knock authentication, manage organizations, and operate
          your identity platform with clear APIs and developer tools.
        </p>
        <Link className={styles.primary} href="/quick-start">
          Start integrating <span aria-hidden="true">→</span>
        </Link>
      </section>

      <section className={styles.section} aria-labelledby="guides-heading">
        <div className={styles.sectionHeading}>
          <p className={styles.eyebrow}>Explore</p>
          <h2 id="guides-heading">Guides and references</h2>
        </div>
        <div className={styles.grid}>
          {guides.map((guide) => (
            <Link className={styles.card} href={guide.href} key={guide.href}>
              <h3>{guide.title}</h3>
              <p>{guide.description}</p>
              <span aria-hidden="true">Read guide ↗</span>
            </Link>
          ))}
        </div>
      </section>

      <footer className={styles.footer}>
        <span>Knock</span>
        <span>Build secure sign-in experiences with confidence.</span>
      </footer>
    </main>
  );
}
