"use client";

import { useState, type FormEvent } from "react";

type Props = {
  params: {
    response_type: string;
    client_id: string;
    redirect_uri: string;
    state: string;
    code_challenge: string;
    code_challenge_method: string;
    scope?: string;
  };
  applicationName: string;
};

export default function OAuthSignUpForm({
  params,
  applicationName,
}: Props) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const signInHref = `/oauth/sign-in?${new URLSearchParams(params).toString()}`;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch("/api/v1/oauth/sign-up", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          firstName,
          lastName,
          email,
          ...(username.trim() ? { username: username.trim() } : {}),
          password,
          ...params,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to create your account.");
        return;
      }

      if (typeof result.redirectTo !== "string") {
        setError("The authorization response was invalid.");
        return;
      }

      window.location.assign(result.redirectTo);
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

        <div className="rounded-2xl border border-white/10 bg-white/4 p-7 shadow-2xl shadow-black/30 sm:p-9">
          <h2 className="text-xl font-semibold">Create your account</h2>
          <p className="mt-2 text-sm text-zinc-400">
            Sign up to continue to{" "}
            <span className="font-medium text-white">{applicationName}</span>.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="oauth-first-name" className="mb-2 block text-sm font-medium">
                  First name
                </label>
                <input
                  id="oauth-first-name"
                  type="text"
                  autoComplete="given-name"
                  maxLength={100}
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  placeholder="First name"
                  className="h-12 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm outline-none transition placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                />
              </div>

              <div>
                <label htmlFor="oauth-last-name" className="mb-2 block text-sm font-medium">
                  Last name
                </label>
                <input
                  id="oauth-last-name"
                  type="text"
                  autoComplete="family-name"
                  maxLength={100}
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  placeholder="Last name"
                  className="h-12 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm outline-none transition placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                />
              </div>
            </div>

            <div>
              <label htmlFor="oauth-signup-email" className="mb-2 block text-sm font-medium">
                Email address
              </label>
              <input
                id="oauth-signup-email"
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

            <div>
              <label htmlFor="oauth-signup-username" className="mb-2 block text-sm font-medium">
                Username <span className="text-zinc-500">(optional)</span>
              </label>
              <input
                id="oauth-signup-username"
                type="text"
                autoComplete="username"
                minLength={3}
                maxLength={30}
                pattern="[A-Za-z0-9_-]{3,30}"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="your_username"
                className="h-12 w-full rounded-xl border border-white/10 bg-black/20 px-4 text-sm outline-none transition placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
              />
              <p className="mt-1 text-xs text-zinc-500">
                3-30 letters, numbers, underscores, or hyphens.
              </p>
            </div>

            <div>
              <label htmlFor="oauth-signup-password" className="mb-2 block text-sm font-medium">
                Password
              </label>
              <div className="relative">
                <input
                  id="oauth-signup-password"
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
              className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Creating account..." : "Create account"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-zinc-400">
            Already have an account?{" "}
            <a href={signInHref} className="font-medium text-violet-400 hover:text-violet-300">
              Sign in
            </a>
          </p>
        </div>

        <p className="mt-6 text-center text-xs text-zinc-600">
          Knock · Customer authentication
        </p>
      </div>
    </main>
  );
}