"use client";

import { useState, type FormEvent } from "react";

type Props = {
  token: string;
  returnTo: string;
};

export default function ResetPasswordForm({ token, returnTo }: Props) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (!token) {
      setError("This password reset link is missing its token.");
      return;
    }

    if (password.length < 12) {
      setError("Your password must contain at least 12 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch("/api/v1/auth/password-reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          newPassword: password,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to reset your password.");
        return;
      }

      setCompleted(true);
      setPassword("");
      setConfirmPassword("");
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
          {completed ? (
            <>
              <div className="mb-5 flex size-12 items-center justify-center rounded-full bg-emerald-500/15 text-2xl text-emerald-400">
                ✓
              </div>
              <h2 className="text-xl font-semibold">Password updated</h2>
              <p className="mt-3 text-sm leading-6 text-zinc-400">
                Your password has been changed and your existing sessions
                have been revoked. Sign in again using your new password.
              </p>
              <a
                href={returnTo || "/oauth/sign-in"}
                className="mt-7 flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500"
              >
                Continue to sign in
              </a>
            </>
          ) : (
            <>
              <h2 className="text-xl font-semibold">Create a new password</h2>
              <p className="mt-2 text-sm leading-6 text-zinc-400">
                Choose a strong password with at least 12 characters.
              </p>

              <form onSubmit={handleSubmit} className="mt-8 space-y-5">
                <div>
                  <label htmlFor="new-password" className="mb-2 block text-sm font-medium">
                    New password
                  </label>
                  <div className="relative">
                    <input
                      id="new-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      minLength={12}
                      maxLength={1024}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="At least 12 characters"
                      className="h-12 w-full rounded-xl border border-white/10 bg-black/20 px-4 pr-20 text-sm outline-none transition placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-zinc-400 hover:text-white"
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="confirm-password" className="mb-2 block text-sm font-medium">
                    Confirm new password
                  </label>
                  <input
                    id="confirm-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={12}
                    maxLength={1024}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Enter your password again"
                    className="h-12 w-full rounded-xl border border-white/10 bg-black/20 px-4 text-sm outline-none transition placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                  />
                </div>

                {error && (
                  <div role="alert" className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-3 text-sm text-red-300">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || !token}
                  className="h-12 w-full rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? "Updating password..." : "Reset password"}
                </button>
              </form>
            </>
          )}
        </section>

        <p className="mt-6 text-center text-xs text-zinc-600">
          Knock · Customer authentication
        </p>
      </div>
    </main>
  );
}