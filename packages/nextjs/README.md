# @knock/nextjs

Next.js server SDK for Knock OAuth authentication. The SDK verifies
access-token cookies on the server, exposes the current user, and provides
route handlers for the hosted OAuth flow.

## Installation

```bash
pnpm add @knock/nextjs
```

Requires Next.js 15 or newer.

## Configure the SDK

Set `Knock_BASE_URL`, `Knock_ENVIRONMENT_ID`,
`Knock_REDIRECT_URI`, and `Knock_COOKIE_SECRET` in server-only
environment variables. The cookie secret must contain at least 32 characters.
Do not prefix it with `NEXT_PUBLIC_`.

```ts
// lib/knock.ts
import { createKnockNextjs } from "@knock/nextjs";

export const Knock = createKnockNextjs({
  baseUrl: process.env.Knock_BASE_URL!,
  environmentId: process.env.Knock_ENVIRONMENT_ID!,
  redirectUri: process.env.Knock_REDIRECT_URI!,
  cookieSecret: process.env.Knock_COOKIE_SECRET!,
  scopes: ["profile:read", "email:read"],
  afterSignInUrl: "/dashboard",
  afterSignOutUrl: "/",
});
```

## Add OAuth routes

```ts
// app/api/auth/sign-in/route.ts
import { Knock } from "@/lib/knock";

export const GET = Knock.handlers().signIn.GET;
```

Create equivalent route files for `signUp.GET`, `callback.GET`,
`refresh.POST`, and `signOut.POST`. The callback path must match the exact
`redirectUri` registered for the application.

## Protect server-rendered pages

```tsx
// app/dashboard/page.tsx
import { redirect } from "next/navigation";
import { Knock } from "@/lib/knock";

export default async function DashboardPage() {
  const session = await Knock.auth();
  if (!session) redirect("/api/auth/sign-in");

  const user = await Knock.currentUser();
  return <h1>Welcome, {user?.firstName ?? "back"}</h1>;
}
```

`Knock.protect()` returns the verified session or redirects to the configured
`signInUrl`. `Knock.getAccessToken()` returns the verified token for
server-side API calls. `currentUser()` requires the `profile:read` scope;
request `email:read` to include email fields.

## Security

Use HTTPS in production and keep the SDK configuration in server-only modules.
The SDK stores access, refresh, and temporary OAuth state in HttpOnly cookies.
Refresh and sign-out handlers reject cross-origin POST requests.
