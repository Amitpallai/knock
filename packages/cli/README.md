# @knock/cli

Scaffold Knock SDK setup and validate server-side environment configuration.

```bash
npx @knock/cli init --framework nextjs
npx @knock/cli init --framework react
npx @knock/cli init --framework node
npx @knock/cli check
```

`init` creates an SDK configuration file and, for server SDKs, a non-secret
`.env.knock.example`. Existing files are preserved unless `--force` is
provided. The React template uses safe sample values that you must replace.
`check` validates server-side `Knock_BASE_URL`,
`Knock_ENVIRONMENT_ID`, and the minimum cookie-secret length when supplied.
