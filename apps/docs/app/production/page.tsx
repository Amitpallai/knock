import Link from "next/link";

const variables = [
  [
    "NODE_ENV",
    "Runtime mode; use production for deployed production services.",
  ],
  [
    "NEXT_PUBLIC_APP_URL",
    "Canonical HTTPS origin for hosted Knock and OAuth callbacks.",
  ],
  ["DATABASE_URL", "PostgreSQL connection string used by the application."],
  ["DIRECT_URL", "Direct PostgreSQL connection for schema migrations."],
  ["REDIS_URL", "Redis connection for rate limits and background queues."],
  ["AUTH_SECRET", "High-entropy secret used by authentication services."],
  ["ENCRYPTION_KEY", "Encryption key used by application secrets."],
  [
    "PASSKEY_RP_ID and PASSKEY_ORIGIN",
    "Passkey relying-party domain and exact browser origin.",
  ],
  [
    "Knock_SSO_ENCRYPTION_KEY",
    "Base64-encoded 32-byte SSO encryption key.",
  ],
  [
    "Knock_SIGNING_KEY_ENCRYPTION_KEY",
    "Base64-encoded 32-byte signing-key encryption key.",
  ],
  [
    "Knock_MFA_ENCRYPTION_KEY",
    "Base64-encoded 32-byte MFA encryption key.",
  ],
  [
    "Knock_COOKIE_SECRET",
    "Server-only Next.js SDK cookie secret (at least 32 characters).",
  ],
  [
    "RESEND_API_KEY and EMAIL_FROM",
    "Email provider credentials and verified sender.",
  ],
  [
    "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
    "Google OAuth client credentials.",
  ],
  [
    "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET",
    "GitHub OAuth app credentials.",
  ],
  [
    "RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET",
    "Billing provider API and webhook credentials.",
  ],
  [
    "R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME",
    "Optional object-storage credentials and bucket.",
  ],
  [
    "SENTRY_DSN and NEXT_PUBLIC_SENTRY_DSN",
    "Server and browser error-monitoring DSNs; the browser DSN is public by design.",
  ],
  [
    "SENTRY_TRACES_SAMPLE_RATE and NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE",
    "Server and browser performance sampling rates from 0 to 1.",
  ],
  [
    "SENTRY_ORG, SENTRY_PROJECT, SENTRY_AUTH_TOKEN",
    "Optional build-time source-map upload configuration; keep the auth token secret.",
  ],
  [
    "AUTHFORGE_DASHBOARD_ORIGIN",
    "Expected dashboard origin for platform mutation protections.",
  ],
  [
    "CRON_SECRET",
    "Secret for scheduled internal jobs that use the shared cron credential.",
  ],
  [
    "Knock_WORKSPACE_CLEANUP_SECRET",
    "Separate bearer secret for the scheduled workspace-retention cleanup.",
  ],
  [
    "Knock_WEBHOOK_ENCRYPTION_KEY",
    "Base64-encoded 32-byte webhook secret encryption key.",
  ],
  [
    "Knock_DEV_SKIP_EMAIL_VERIFICATION",
    "Local development-only email verification bypass; never enable in production.",
  ],
  [
    "Knock_DEV_SKIP_EMAIL_VERIFICATION_EMAIL",
    "The one local-development account allowed by the verification bypass.",
  ],
];

export default function ProductionPage() {
  return (
    <main className="docs-content">
      <Link href="/">← Knock docs</Link>
      <p className="docs-eyebrow">Operations</p>
      <h1>Production readiness</h1>
      <p>
        Treat every deployment as a security-sensitive identity system. This
        checklist is operational guidance, not a claim of independent
        certification or completed penetration testing.
      </p>

      <h2>Configuration reference</h2>
      <dl className="docs-variable-list">
        {variables.map(([name, description]) => (
          <div key={name}>
            <dt>
              <code>{name}</code>
            </dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
      <p>
        See <code>apps/web/.env.example</code> for the full variable list,
        including OAuth providers, passkeys, monitoring, retention jobs, and
        optional services. Set secrets in the deployment secret manager; never
        expose them through
        <code> NEXT_PUBLIC_</code> variables or logs.
      </p>

      <h2>Deployment and operations</h2>
      <ul>
        <li>Use HTTPS and exact registered OAuth redirect URIs.</li>
        <li>
          Generate unique, high-entropy secrets and encryption keys per
          environment.
        </li>
        <li>
          Verify email delivery, DNS records, webhook signatures, and provider
          callbacks.
        </li>
        <li>
          Apply migrations as a separate deployment step and check the schema
          before switching traffic.
        </li>
        <li>
          Run the webhook worker under a process supervisor and alert on its
          missing Redis lease.
        </li>
        <li>
          Use Sentry error and trace alerts; tune sampling and remove secrets
          and personal data from telemetry.
        </li>
        <li>
          Monitor database/Redis health, API latency, failed authentication
          rates, webhook dead letters, and retention backlog.
        </li>
        <li>
          Schedule workspace retention cleanup and alert when expired rows
          remain past the cleanup window.
        </li>
        <li>
          Monitor backups through your database provider, encrypt them, and test
          restore to an isolated environment.
        </li>
        <li>
          Use staged rollout, health checks, and a documented rollback to the
          last known-good application and schema-compatible release.
        </li>
      </ul>

      <h2>Disaster recovery and incident response</h2>
      <ol>
        <li>
          Set recovery time and recovery point objectives based on business
          impact.
        </li>
        <li>
          Keep encrypted backups in a separate account or region and restrict
          restore permissions.
        </li>
        <li>
          Practice point-in-time restore, key recovery, and application
          rollback; record measured recovery time.
        </li>
        <li>
          During an incident, contain access, preserve relevant audit and
          provider logs, rotate affected credentials, and communicate through
          the approved incident channel.
        </li>
        <li>
          After recovery, reconcile sessions, identity-provider state, webhook
          deliveries, and pending retention jobs.
        </li>
      </ol>
      <p>
        Backup creation, backup alerting, external status pages, and
        incident-response communications require deployment/provider
        configuration. This repository does not independently verify backups or
        operate those external services.
      </p>

      <h2>External assurance</h2>
      <p>
        A status page, independent penetration test, SOC 2 evidence collection,
        vendor risk review, control-owner assignments, and SOC 2
        audit/certification require operational ownership and external
        assessment. This codebase does not itself establish those assurances.
      </p>
    </main>
  );
}
