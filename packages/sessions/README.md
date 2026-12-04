# @knock/sessions

Node.js verifier for Knock RS256 access tokens using environment-specific
JWKS. This package is also used internally by the Next.js and Node.js SDKs.

```bash
npm install @knock/sessions
```

```ts
import { createKnockSessionVerifier } from "@knock/sessions";

const verifier = createKnockSessionVerifier({
  baseUrl: process.env.Knock_BASE_URL!,
  environmentId: process.env.Knock_ENVIRONMENT_ID!,
});

const claims = await verifier.verifyAccessToken(bearerToken);
if (!claims) {
  // Reject the request.
}
```

Use HTTPS in production and validate authorization/roles in your own backend.
