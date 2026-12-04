# @knock/react

React client SDK for Knock hosted OAuth authentication.

## Installation

```bash
pnpm add @knock/react
```

Requires React 18 or newer.

## Provider

Wrap your application with KnockProvider:

```tsx
"use client";

import { KnockProvider } from "@knock/react";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <KnockProvider
      baseUrl="https://auth.example.com"
      environmentId="YOUR_ENVIRONMENT_ID"
      redirectUri="https://your-app.example.com/auth/callback"
      scopes={["profile:read", "email:read"]}
    >
      {children}
    </KnockProvider>
  );
}
```

## Hooks

- useAuth(): authentication state and authentication methods.
- useUser(): current user and authentication state.
- useSession(): session state and token methods.

## Components

- SignIn and SignUp: accessible entry cards that redirect to Knock-hosted
  authentication, including its MFA and account recovery flows.
- UserAvatar and UserProfile: display the signed-in user's image or initials,
  name, username, and (when granted) email.
- SignedIn and SignedOut: conditional rendering.
- SignInButton and SignUpButton: hosted authentication.
- SignOutButton: revoke and clear the current session.
- UserButton: display the signed-in user and sign out.
- CreateOrganization: collect an organization name and slug, then call your
  organization-creation handler.
- Protect: conditionally render children based on caller-provided roles or
  permissions. This is a presentation helper, not an authorization boundary.
- MFASetup, PasskeyManager, SessionManager, EmailVerification, and
  PasswordReset: accessible account-security interfaces driven by async
  callbacks and data supplied by your application.
- OrganizationSwitcher, OrganizationProfile, and OrganizationList: render
  organization navigation and profile summaries.
- OrganizationMembers and OrganizationInvitations: display membership and
  invitation workflows with caller-provided authorized actions.
- OrganizationRoleManager and OrganizationSecuritySettings: manage custom
  permission sets and organization security/session policies.
- OrganizationDomainManager and OrganizationAuditHistory: manage verified
  organization domains and render organization audit events.

Organization management components are controlled: load data through the
organization API, pass it as props, and connect callbacks to the corresponding
authenticated endpoints. The server enforces organization permissions; hiding
controls in the client is not an authorization boundary.

Account-management components follow the same controlled pattern. For
example, `PasskeyManager` accepts the current passkey list and `onAdd` /
`onRemove` handlers; `SessionManager` accepts sessions and revocation handlers.
These callbacks should call your authenticated API and update the supplied data
after success. `PasswordReset` accepts `onRequestReset(email)` when no `token`
is supplied, or `onReset({ token, newPassword })` when completing a reset.
`MFASetup` receives the server-generated QR/setup URI and passes the entered
verification code to `onEnable` or `onDisable`.

Authentication cards, account-security components, and organization
navigation/profile components accept a `labels` object for translated
strings. `SignIn` and `SignUp` accept the same labels object; action buttons
can be translated through their `children` prop. Components expose
`className` where appropriate. Import the optional stylesheet for the default
accessible layout; customize appearance with `className` and the
`--knock-*` CSS variables. Native form controls support keyboard
navigation, visible focus, and associated labels.

Import the optional stylesheet for the default card styling:

```tsx
import "@knock/react/styles.css";
```

The cards accept `className`, `title`, `description`, action-label, and
`redirectUrl` props. Override the `--knock-*` CSS variables to match your
application theme.

Authentication buttons support `redirectUrl` and `onError`. A redirect URL must
remain on the current application origin. Authentication errors are also
rendered with `role="alert"`.

## Provider options

`baseUrl`, `environmentId`, `redirectUri`, `scopes`, `tokenStorage`,
`fetchTimeoutMs`, and `autoRefresh`.

`baseUrl` must be an HTTPS origin (localhost is allowed for development).
Register the exact `redirectUri` in the Knock dashboard. `fetchTimeoutMs`
defaults to 10 seconds and accepts values from 250 to 120000 milliseconds.

Token storage defaults to memory. `sessionStorage` persists tokens for the
current browser tab.

## Security

Use HTTPS in production. Register exact callback URLs. Request only required scopes.
Never expose tokens in logs. Use @knock/nextjs or backend verification for server-side protection.
