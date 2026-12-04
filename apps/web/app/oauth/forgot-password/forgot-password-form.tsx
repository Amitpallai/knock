"use client";

import { useState, type FormEvent } from "react";

type Props = {
  returnTo: string;
};

export default function ForgotPasswordForm({ returnTo }: Props) {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setMessage("");
    setError("");

    try {
      const response = await fetch("/api/v1/auth/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, ...(returnTo ? { returnTo } : {}) }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to process your request.");
        return;
      }

      setMessage(
        result.message ||
          "If an account exists for this email, a password reset link will be sent shortly.",
      );
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setLoading(false);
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
          <h2 className="text-xl font-semibold">Forgot your password?</h2>
          <p className="mt-2 text-sm leading-6 text-zinc-400">
            Enter your account email address. If you normally sign in with a
            username, use the email address linked to that account. If an
            account exists, we will send you a link to reset your password.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div>
              <label htmlFor="reset-request-email" className="mb-2 block text-sm font-medium">
                Email address
              </label>
              <input
                id="reset-request-email"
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

            {message && (
              <div role="status" className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-3 text-sm text-emerald-300">
                {message}
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-3 text-sm text-red-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="h-12 w-full rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Sending..." : "Send reset link"}
            </button>
          </form>

          <p className="mt-7 text-center text-sm text-zinc-400">
            Remembered your password?{" "}
            <a href={returnTo || "/oauth/sign-in"} className="font-medium text-violet-400 hover:text-violet-300">
              Sign in
            </a>
          </p>
        </section>

        <p className="mt-6 text-center text-xs text-zinc-600">
          Knock · Customer authentication
        </p>
      </div>
    </main>
  );
}