"use client";

import { useState } from "react";
import Link from "next/link";

type Props = {
  token: string;
};

export default function AcceptInvitationClient({ token }: Props) {
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<"ready" | "success" | "error">("ready");
  const [message, setMessage] = useState("");

  async function acceptInvitation() {
    setLoading(true);
    setMessage("");

    try {
      const response = await fetch("/api/v1/platform/invitations/accept", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token }),
      });

      const result = await response.json();

      if (!response.ok) {
        setStatus("error");
        setMessage(
          result.error || "Unable to accept this invitation.",
        );
        return;
      }

      setStatus("success");
      setMessage("Your workspace membership is now active.");
    } catch {
      setStatus("error");
      setMessage("Unable to connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 py-12 text-white">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/4 p-8 shadow-2xl shadow-black/30">
        <div className="mb-6 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-bold">
          A
        </div>

        {status === "success" ? (
          <>
            <h1 className="text-2xl font-bold">Invitation accepted</h1>
            <p className="mt-3 text-sm text-zinc-400">{message}</p>
            <Link
              href="/dashboard"
              className="mt-7 inline-flex rounded-lg bg-violet-600 px-5 py-3 text-sm font-semibold hover:bg-violet-500"
            >
              Go to dashboard
            </Link>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-bold">Accept workspace invitation</h1>
            <p className="mt-3 text-sm text-zinc-400">
              Confirm that you want to join this Knock workspace. You must
              be signed in with the platform account matching the invitation
              email.
            </p>

            {status === "error" && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300"
              >
                {message}
              </div>
            )}

            <button
              type="button"
              onClick={acceptInvitation}
              disabled={loading}
              className="mt-7 flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Accepting invitation..." : "Accept invitation"}
            </button>

            <Link
              href="/dashboard"
              className="mt-4 block text-center text-sm text-zinc-400 hover:text-white"
            >
              Cancel and return to dashboard
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
