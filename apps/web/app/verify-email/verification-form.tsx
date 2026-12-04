"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Props = {
  token: string;
  returnTo: string;
  email: string;
  authenticated: boolean;
  verified: boolean;
};

export default function PlatformVerificationForm({
  token,
  returnTo,
  email,
  authenticated,
  verified,
}: Props) {
  const router = useRouter();

  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [success, setSuccess] = useState(
    verified ? "Your email address is already verified." : "",
  );
  const [error, setError] = useState("");
  const [resendMessage, setResendMessage] = useState("");

  async function verifyEmail() {
    if (!token) {
      setError("The verification link is missing or malformed.");
      return;
    }

    setLoading(true);
    setError("");
    setSuccess("");

    try {
      const response = await fetch("/api/v1/platform/verification/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to verify this email address.");
        return;
      }

      setSuccess(result.message || "Your email address has been verified.");
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function resendEmail() {
    setResending(true);
    setError("");
    setResendMessage("");

    try {
      const response = await fetch(
        "/api/v1/platform/verification/resend",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to send a verification email.");
        return;
      }

      setResendMessage(
        result.message || "If your account requires verification, an email has been sent.",
      );
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setResending(false);
    }
  }

  function continueToDestination() {
    router.replace(authenticated ? returnTo : "/sign-in");
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 py-12 text-white">
      <div className="w-full max-w-md">
        <div className="mb-9 text-center">
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-bold shadow-lg shadow-violet-950/40">
            A
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Verify your email</h1>
          <p className="mt-2 text-sm text-zinc-400">
            Confirm your email address to unlock your Knock platform account.
          </p>
        </div>

        <section className="rounded-2xl border border-white/10 bg-white/4 p-7 shadow-2xl shadow-black/30 sm:p-9">
          {email && (
            <p className="mb-5 text-center text-sm text-zinc-300">
              Verification for <span className="font-medium text-white">{email}</span>
            </p>
          )}

          {success && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300"
            >
              {success}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300"
            >
              {error}
            </div>
          )}

          {resendMessage && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-white/10 bg-white/5 px-4 py-3 text-sm text-zinc-300"
            >
              {resendMessage}
            </div>
          )}

          {token && !success && (
            <button
              type="button"
              onClick={verifyEmail}
              disabled={loading}
              className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Verifying..." : "Verify email address"}
            </button>
          )}

          {authenticated && !verified && (
            <button
              type="button"
              onClick={resendEmail}
              disabled={resending}
              className="mt-3 flex h-12 w-full items-center justify-center rounded-xl border border-white/10 bg-white/5 font-semibold transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {resending ? "Sending..." : "Resend verification email"}
            </button>
          )}

          {success && (
            <button
              type="button"
              onClick={continueToDestination}
              className="mt-3 flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500"
            >
              {authenticated ? "Continue to Knock" : "Continue to sign in"}
            </button>
          )}

          {!token && !authenticated && !success && (
            <a
              href="/sign-in"
              className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500"
            >
              Go to sign in
            </a>
          )}

          <p className="mt-7 text-center text-xs text-zinc-500">
            Verification links expire after 24 hours and can only be used once.
          </p>
        </section>
      </div>
    </main>
  );
}