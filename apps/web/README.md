This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load Inter, a custom Google Font.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Customer user administration

Workspace owners and admins can manage customer profiles, account status, email verification, password resets, user activity, bulk status changes, and CSV export from `/dashboard/users`. Profile edits, status changes, password reset requests, deletion requests, exports, and impersonation are recorded in the environment audit log.

Customer deletion is recoverable for 30 days. Schedule a recurring `POST /api/v1/internal/customer-user-retention` request with `Authorization: Bearer <CRON_SECRET>` to permanently purge expired accounts in bounded batches. Set a random `CRON_SECRET` of at least 32 characters in the web application environment.

Impersonation is restricted to workspace owners, requires a reason, expires within 15 minutes, and issues only short-lived tokens scoped to `profile:read`. Treat the returned token as a secret; responses are marked `no-store`.

The customer user API is environment-scoped:

- `GET /api/v1/platform/environments/{environmentId}/users/{userId}` retrieves a customer profile.
- `PATCH` on that route updates the profile; `DELETE` schedules deletion.
- `GET /api/v1/platform/environments/{environmentId}/users/{userId}/activity` returns recent sessions and audit events.
- `POST /api/v1/platform/environments/{environmentId}/users/{userId}/actions` performs password reset, email verification, restore, or impersonation actions.
- `PATCH /api/v1/platform/environments/{environmentId}/users/bulk` enables bounded bulk disable/reactivate.
- `GET /api/v1/platform/environments/{environmentId}/users/export` downloads a CSV, capped at 10,000 users.
