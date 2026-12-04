# Knock Auth Server

## Webhook delivery worker

Run the dedicated worker as a long-lived service:

```bash
pnpm --filter @knock/auth-server webhooks:worker
```

Configure `DATABASE_URL` and `REDIS_URL` in the worker environment. The process
polls queued deliveries, retries eligible failures, and holds a Redis lease with
a heartbeat so only one worker instance claims batches at a time. It handles
`SIGINT` and `SIGTERM` by finishing the active batch, releasing its lease, and
closing database and Redis connections.

## Passkeys and passwordless sign-in

The hosted OAuth sign-in page supports passkeys, email sign-in links, and
one-time email codes. Configure `PASSKEY_RP_ID` to the relying-party domain and
`PASSKEY_ORIGIN` to the exact hosted sign-in origin (for local development,
`localhost` and `http://localhost:3000`). Production origins must use HTTPS.
Email methods use the existing Resend configuration: `RESEND_API_KEY` and
`EMAIL_FROM`.

Apply the database migration before enabling passkeys or email-code sign-in.

## Enterprise SSO and SCIM

Apply the enterprise SSO and SCIM database migration and set
`NEXT_PUBLIC_APP_URL` to the canonical public URL of the web application. Set
`Knock_SSO_ENCRYPTION_KEY` to base64-encoded random 32-byte key material;
for example, generate one with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Keep this key stable and secret: it encrypts OIDC client secrets at rest, and
the current implementation does not support rotating it without reconfiguring
those secrets.

Organization owners and admins configure OIDC or SAML, verify email domains,
and manage SCIM tokens in the organization settings screen. Publish the
displayed TXT record at `_knock-sso.<domain>` and verify it before using
SSO. Enforcing SSO additionally requires an enabled connection and at least one
verified domain.

The SAML service-provider metadata is available at
`/api/v1/public/organizations/<organizationId>/sso/saml/metadata`; configure
the identity provider with the entity ID and assertion consumer URL in that
metadata. OIDC and SAML callbacks are
`/api/v1/oauth/sso/oidc/callback` and
`/api/v1/oauth/sso/saml/callback`, respectively.

SCIM tokens are created and revoked in organization settings and are displayed
only once. Use the SCIM base URL
`/api/scim/v2/organizations/<organizationId>` with its `Users` and `Groups`
resources. Tokens are organization-scoped, expire after one year, and are
rate-limited.

## Workspace deletion retention

Workspace owners can schedule deletion from the dashboard. The workspace stays
available for 30 days and can be restored by canceling the schedule. To purge
expired workspaces, configure `Knock_WORKSPACE_CLEANUP_SECRET` and schedule
a POST request to `/api/internal/workspace-retention` with that value as a
Bearer token. Keep the cleanup secret separate from dashboard and customer
credentials.
