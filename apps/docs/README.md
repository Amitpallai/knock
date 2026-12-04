# Knock documentation

This Next.js app contains the Knock integration and operations guides.

## Run locally

From the repository root:

```bash
pnpm --filter docs dev
```

The documentation app runs on port 3001. Its routes are:

- `/` — documentation index
- `/quick-start` — React and Next.js integration quick start
- `/reference` — SDK and API areas
- `/api-reference` — generated public HTTP endpoint and method index
- `/production` — environment configuration and production-readiness checklist
- `/sdks` — React, Next.js, Node.js, Python, and Go integration guidance
- `/oauth` — Authorization Code with PKCE integration guide
- `/enterprise` — OIDC, SAML, and SCIM operations
- `/webhooks` — signatures, retries, and dead-letter handling
- `/migrations` — migration planning from Clerk or Auth0
- `/troubleshooting` — common integration and operations errors
- `/playground` — interactive, read-only public JWKS request

Validate changes with:

```bash
pnpm --filter docs check-types
pnpm --filter docs build
```

The guides describe the SDKs and APIs currently present in this repository.
External assurance work such as penetration testing, status-page operation,
and SOC 2 certification is not implied by these guides.
