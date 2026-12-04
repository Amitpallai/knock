# Knock

Knock is an authentication and identity platform for applications. This
repository is a pnpm/Turborepo monorepo containing the hosted dashboard and API,
authentication services, SDKs, and documentation.

## What is in this repository?

### Applications

- `apps/web` — Next.js dashboard, hosted authentication pages, and versioned
  platform API.
- `apps/docs` — integration, API, and production documentation.
- `apps/playground` — a sample Next.js application demonstrating the SDKs.

### Packages

- `packages/auth-core` — shared authentication primitives and validation.
- `packages/auth-server` — server-side authentication, identity, organization,
  and webhook services.
- `packages/database` — Prisma schema, migrations, and database client.
- `packages/sessions` — access-token and session verification.
- `packages/node` — Node.js backend SDK.
- `packages/nextjs` — Next.js server SDK and OAuth helpers.
- `packages/react` — React SDK and authentication components.
- `packages/cli` — CLI for SDK setup and environment checks.
- `packages/ui` — shared UI components.
- `packages/eslint-config` and `packages/typescript-config` — shared
  development configuration.

The `tests` directory contains end-to-end, integration, and security tests.

## Requirements

- Node.js 24 or newer (the repository root declares `>=24`).
- pnpm 11.25.0 (the version pinned in the root `package.json`).
- PostgreSQL and Redis for running the complete dashboard and authentication
  services locally.

## Getting started

Install dependencies from the repository root:

```bash
pnpm install
```

### Run the documentation

The docs site does not require the dashboard environment:

```bash
pnpm --filter docs dev
```

Open [http://localhost:3001](http://localhost:3001).

### Run the dashboard

1. Copy `apps/web/.env.example` to `apps/web/.env.local`.
2. Set the required database, Redis, and authentication values for your local
   environment. Optional integrations (email, OAuth providers, billing,
   storage, and monitoring) can be configured as needed. Do not commit
   `.env.local` or real credentials.
3. Validate and generate the database client, then apply migrations:

   ```bash
   pnpm --filter database db:validate
   pnpm --filter database db:generate
   pnpm --filter database db:migrate
   ```

4. Start the dashboard:

   ```bash
   pnpm --filter web dev
   ```

The dashboard runs at [http://localhost:3000](http://localhost:3000). On a
fresh deployment, use `/sign-up` to create the initial platform owner,
workspace, and application. This one-time owner registration closes after
platform initialization and does not require email verification. Add
subsequent platform users through workspace invitations. Existing deployments
can continue using the `@knock/auth-server` bootstrap script.

### Run the SDK playground

Copy `apps/playground/.env.example` to `apps/playground/.env.local`, configure
the Knock base URL and development environment ID, and start the app:

```bash
pnpm --filter playground dev
```

The playground runs at [http://localhost:4000](http://localhost:4000).

## Common commands

Run all configured apps in development, or build, lint, and type-check the
workspace from the repository root:

```bash
pnpm dev
pnpm build
pnpm lint
pnpm check-types
```

Run tests for the published SDK packages:

```bash
pnpm test:sdk
```

Run focused tests:

```bash
pnpm --filter @knock/auth-server test
pnpm --filter web test
```

Other useful commands:

```bash
pnpm --filter database db:studio
pnpm --filter @knock/auth-server webhooks:worker
pnpm --filter @knock/auth-server billing:webhooks:worker
```

The webhook workers require database and Redis configuration. See
[the auth-server operations notes](packages/auth-server/README.md) for worker,
passkey, SSO, SCIM, and retention setup.

## Documentation

The docs site includes guides for the quick start, SDKs, OAuth, enterprise
SSO/SCIM, webhooks, migrations, troubleshooting, and production operations.
See the [docs app README](apps/docs/README.md) for its route list and local
validation commands.

The dashboard environment template is
[apps/web/.env.example](apps/web/.env.example). Keep deployment credentials
and encryption keys in a secret manager, use HTTPS and exact OAuth redirect
URIs, and configure database backups and monitored background workers. Review
the [production guide](apps/docs/app/production/page.tsx) before deployment.

Independent penetration testing, hosted status-page operations, and SOC 2
audits/certification require external work and are not provided by this
repository.
