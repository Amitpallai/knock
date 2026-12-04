"use client";

import { useState, type FormEvent } from "react";

type Props = {
  token: string;
  returnTo?: string;
};

export default function VerifyEmailForm({ token, returnTo }: Props) {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [verified, setVerified] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function verifyToken() {
    if (!token) return;

    setLoading(true);
    setError("");
    setMessage("");

    try {
      const response = await fetch("/api/v1/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "This verification link is invalid or expired.");
        return;
      }

      setVerified(true);
      setMessage(result.message || "Your email address has been verified.");
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function resendVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResending(true);
    setError("");
    setMessage("");

    try {
      const response = await fetch("/api/v1/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to process your request.");
        return;
      }

      setMessage(
        result.message ||
          "If an account needs verification, an email will be sent shortly.",
      );
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setResending(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 py-12 text-white">
      <div className="w-full max-w-md">
        <div className="mb-9 text-center">
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-bold shadow-lg shadow-violet-950/40">
            A
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Knock</h1>
          <p className="mt-2 text-sm text-zinc-400">
            Secure authentication for your applications
          </p>
        </div>

        <section className="rounded-2xl border border-white/10 bg-white/4 p-7 shadow-2xl shadow-black/30 sm:p-9">
          {verified ? (
            <>
              <div className="mb-5 flex size-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
                <span className="text-2xl">✓</span>
              </div>
              <h2 className="text-xl font-semibold">Email verified</h2>
              <p className="mt-3 text-sm leading-6 text-zinc-400">
                {message}
              </p>

              {returnTo ? (
                <button
                  type="button"
                  onClick={() => window.location.assign(returnTo)}
                  className="mt-7 h-12 w-full rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500"
                >
                  Continue to application
                </button>
              ) : (
                <p className="mt-6 text-sm leading-6 text-zinc-400">
                  Your email is verified. Return to the application tab to
                  continue, or <a href="/oauth/sign-in" className="text-violet-400 hover:text-violet-300">sign in</a>.
                </p>
              )}
            </>
          ) : (
            <>
              <h2 className="text-xl font-semibold">
                Verify your email address
              </h2>
              <p className="mt-2 text-sm leading-6 text-zinc-400">
                Confirm your email address to protect your account and
                continue to your application.
              </p>

              {token && (
                <button
                  type="button"
                  onClick={verifyToken}
                  disabled={loading}
                  className="mt-7 h-12 w-full rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? "Verifying..." : "Verify email address"}
                </button>
              )}

              <div className="my-7 border-t border-white/10" />

              <h3 className="font-medium">Need a new verification email?</h3>
              <form onSubmit={resendVerification} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="verification-email" className="mb-2 block text-sm font-medium">
                    Email address
                  </label>
                  <input
                    id="verification-email"
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={320}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    className="h-12 w-full rounded-xl border border-white/10 bg-black/20 px-4 text-sm outline-none transition placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={resending}
                  className="h-12 w-full rounded-xl border border-white/10 bg-white/5 font-medium transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {resending ? "Sending..." : "Resend verification email"}
                </button>
              </form>
            </>
          )}

          {message && !verified && (
            <div role="status" className="mt-5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-3 text-sm text-emerald-300">
              {message}
            </div>
          )}

          {error && (
            <div role="alert" className="mt-5 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-3 text-sm text-red-300">
              {error}
            </div>
          )}
        </section>

        <p className="mt-6 text-center text-xs text-zinc-600">
          Knock · Customer authentication
        </p>
      </div>
    </main>
  );
}