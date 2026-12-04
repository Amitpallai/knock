import Link from "next/link";
import AcceptInvitationClient from "./accept-invitation-client";
import { redirect } from "next/navigation";
import { getPlatformSession } from "@/lib/platform-auth";
import { isEmailVerificationRequired } from "@/lib/email-verification";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{ token?: string }>;
};

export default async function AcceptInvitationPage({
  searchParams,
}: PageProps) {
  const [{ token }, session] = await Promise.all([
    searchParams,
    getPlatformSession(),
  ]);

  const validToken =
    typeof token === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(token);

  if (!validToken) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 text-white">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/4 p-8 text-center">
          <h1 className="text-2xl font-bold">Invalid invitation link</h1>
          <p className="mt-3 text-sm text-zinc-400">
            This invitation link is missing or malformed. Ask the workspace
            administrator to send you a new invitation.
          </p>
          <Link
            href="/sign-in"
            className="mt-6 inline-flex rounded-lg bg-violet-600 px-5 py-3 text-sm font-semibold hover:bg-violet-500"
          >
            Go to sign in
          </Link>
        </div>
      </main>
    );
  }

  const returnTo = `/accept-invitation?token=${encodeURIComponent(token)}`;

  if (!session) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 text-white">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/4 p-8 text-center">
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-bold">
            A
          </div>
          <h1 className="text-2xl font-bold">Youâ€™re invited to Knock</h1>
          <p className="mt-3 text-sm text-zinc-400">
            Sign in to the Knock platform account associated with the
            invitation email to continue.
          </p>
          <Link
            href={`/sign-in?returnTo=${encodeURIComponent(returnTo)}`}
            className="mt-6 inline-flex rounded-lg bg-violet-600 px-5 py-3 text-sm font-semibold hover:bg-violet-500"
          >
            Sign in to continue
          </Link>
        </div>
      </main>
    );
  }

  if (isEmailVerificationRequired(session.user.email, session.user.emailVerifiedAt)) {
    redirect(`/verify-email?returnTo=${encodeURIComponent(returnTo)}`);
  }

  return <AcceptInvitationClient token={token} />;
}