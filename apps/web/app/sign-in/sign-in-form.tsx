"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type SignInFormProps = {
  returnTo: string;
};

export default function SignInForm({ returnTo }: SignInFormProps) {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");
    setLoading(true);

    try {
      const response = await fetch("/api/v1/platform/sign-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, password }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to sign in.");
        return;
      }

      if (result.emailVerificationRequired === true) {
        router.replace(
          `/verify-email?returnTo=${encodeURIComponent(returnTo)}`,
        );
      } else {
        router.replace(returnTo);
      }

      router.refresh();
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12 text-foreground">
      <div className="w-full max-w-md">
        <div className="mb-9 text-center">
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-white text-xl font-bold shadow-lg shadow-violet-950/40">
            A
          </div>

          <h1 className="text-3xl font-bold tracking-tight">Knock</h1>

          <p className="mt-2 text-sm text-muted-foreground">
            Developer authentication platform
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-7 shadow-2xl shadow-black/30 sm:p-9">
          <h2 className="text-xl font-semibold">Welcome back</h2>

          <p className="mt-2 text-sm text-muted-foreground">
            Sign in to your Knock platform account.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div>
              <label htmlFor="email" className="mb-2 block text-sm font-medium">
                Email address
              </label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                required
                maxLength={320}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                className="h-12 w-full rounded-xl border border-border bg-background px-4 text-sm outline-none transition placeholder:text-muted-foreground focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
              />
            </div>

            <div>
              <label htmlFor="password" className="mb-2 block text-sm font-medium">
                Password
              </label>

              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  maxLength={1024}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  className="h-12 w-full rounded-xl border border-border bg-background px-4 pr-20 text-sm outline-none transition placeholder:text-muted-foreground focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                />

                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-3 text-sm text-red-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 text-white font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Signing in..." : "Sign in"}
            </button>
          </form>

          <p className="mt-7 text-center text-xs text-muted-foreground">
            Secure authentication powered by Knock
          </p>
        </div>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Knock Platform · Owner access
        </p>
        <p className="mt-3 text-center text-sm text-muted-foreground">
          Need to initialize Knock?{" "}
          <Link href="/sign-up" className="font-medium text-violet-600 hover:underline">
            Create the first owner account
          </Link>
        </p>
      </div>
    </main>
  );
}
