"use client";

import { useState } from "react";
import { CheckCircle2, LoaderCircle, ShieldCheck, XCircle } from "lucide-react";

type Props = {
  token: string;
};

type Result = {
  error?: string;
  code?: string;
  organization?: {
    id?: string;
    name?: string;
    slug?: string;
  };
};

export default function AcceptOrganizationInvitation({ token }: Props) {
  const [working, setWorking] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [organizationName, setOrganizationName] = useState("");
  const [error, setError] = useState("");

  const validToken = /^[A-Za-z0-9_-]{43}$/.test(token);

  async function acceptInvitation() {
    if (!validToken || working || accepted) return;

    setWorking(true);
    setError("");
    setSignedOut(false);

    try {
      const response = await fetch("/api/v1/organizations/invitations/accept", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token }),
      });

      let result: Result = {};
      try {
        result = (await response.json()) as Result;
      } catch {
        result = {};
      }

      if (response.status === 401) {
        setSignedOut(true);
        return;
      }

      if (!response.ok) {
        throw new Error(result.error || "This invitation could not be accepted.");
      }

      setOrganizationName(result.organization?.name || "your organization");
      setAccepted(true);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to accept this invitation. Please try again.",
      );
    } finally {
      setWorking(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 py-10 text-white">
      <section className="w-full max-w-lg rounded-2xl border border-white/10 bg-white/[0.035] p-7 shadow-2xl sm:p-9">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-300">
          {accepted ? (
            <CheckCircle2 className="size-7" />
          ) : (
            <ShieldCheck className="size-7" />
          )}
        </div>

        <p className="mt-6 text-xs font-semibold tracking-[0.16em] text-violet-400">
          Knock ORGANIZATIONS
        </p>

        <h1 className="mt-2 text-2xl font-bold tracking-tight">
          {accepted ? "Invitation accepted" : "Accept your invitation"}
        </h1>

        {accepted ? (
          <>
            <p className="mt-3 text-sm leading-6 text-zinc-400">
              You are now a member of {organizationName}. You can return to your
              application and continue.
            </p>
            <a
              href="/oauth/account"
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-500"
            >
              Open account settings
            </a>
          </>
        ) : !validToken ? (
          <p role="alert" className="mt-3 text-sm leading-6 text-red-300">
            This invitation link is invalid or incomplete. Ask the organization
            administrator to send a new invitation.
          </p>
        ) : (
          <>
            <p className="mt-3 text-sm leading-6 text-zinc-400">
              Accept this invitation using the customer account whose verified
              email address received the invitation.
            </p>

            {signedOut && (
              <div className="mt-5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] p-4 text-sm leading-6 text-amber-200">
                You need to sign in first. Sign in through the application that
                invited you, then return to this same invitation link and retry.
                The invitation has not been consumed.
              </div>
            )}

            {error && (
              <div role="alert" className="mt-5 flex gap-2 rounded-xl border border-red-500/25 bg-red-500/[0.07] p-4 text-sm text-red-200">
                <XCircle className="mt-0.5 size-4 shrink-0" />
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={() => void acceptInvitation()}
              disabled={working}
              className="mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {working && <LoaderCircle className="size-4 animate-spin" />}
              {working ? "Checking invitation..." : signedOut ? "Retry after signing in" : "Accept invitation"}
            </button>
          </>
        )}
      </section>
    </main>
  );
}