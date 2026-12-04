# @knock/node

Node.js backend SDK for verifying Knock access tokens and fetching the
associated user profile.

```bash
npm install @knock/node
```

```ts
import { createKnockNode } from "@knock/node";

const Knock = createKnockNode({
  baseUrl: process.env.Knock_BASE_URL!,
  environmentId: process.env.Knock_ENVIRONMENT_ID!,
});

export async function resolveRequestUser(authorization?: string) {
  const token = authorization?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return null;

  const claims = await Knock.verifyAccessToken(token);
  if (!claims) return null;
  return Knock.getUser(token);
}
```

`verifyAccessToken` validates the RS256 signature against the environment's
public JWKS and returns `null` for invalid tokens. `getUser` also requires the
`profile:read` scope and validates the API response. Never treat a client-side
role or permission check as server authorization.
