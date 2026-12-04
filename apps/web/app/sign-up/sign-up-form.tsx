"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export default function SignUpForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [applicationName, setApplicationName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch("/api/v1/platform/sign-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          password,
          workspaceName,
          applicationName,
        }),
      });
      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to create the owner account.");
        return;
      }

      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12 text-foreground">
      <div className="w-full max-w-lg">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-bold text-white">
            A
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Create your Knock platform</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Set up the first owner, workspace, and application.
          </p>
        </div>

        <section className="rounded-2xl border border-border bg-card p-7 shadow-xl sm:p-9">
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block text-sm font-medium" htmlFor="owner-name">
              Your name
              <input
                id="owner-name"
                autoComplete="name"
                required
                minLength={2}
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm"
              />
            </label>

            <label className="block text-sm font-medium" htmlFor="owner-email">
              Email address
              <input
                id="owner-email"
                type="email"
                autoComplete="email"
                required
                maxLength={320}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm"
              />
            </label>

            <label className="block text-sm font-medium" htmlFor="owner-password">
              Password
              <input
                id="owner-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={1024}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm"
              />
              <span className="mt-1 block text-xs text-muted-foreground">
                Use at least 12 characters.
              </span>
            </label>

            <div className="border-t border-border pt-4">
              <h2 className="font-semibold">Initial setup</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                We’ll create a workspace and an application with Development,
                Staging, and Production environments.
              </p>
            </div>

            <label className="block text-sm font-medium" htmlFor="workspace-name">
              Workspace name
              <input
                id="workspace-name"
                required
                minLength={2}
                maxLength={80}
                value={workspaceName}
                onChange={(event) => setWorkspaceName(event.target.value)}
                placeholder="My workspace"
                className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm"
              />
            </label>

            <label className="block text-sm font-medium" htmlFor="application-name">
              Application name
              <input
                id="application-name"
                required
                minLength={2}
                maxLength={80}
                value={applicationName}
                onChange={(event) => setApplicationName(event.target.value)}
                placeholder="My application"
                className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm"
              />
            </label>

            {error ? (
              <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-600">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={loading}
              className="flex h-11 w-full items-center justify-center rounded-lg bg-violet-600 font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Creating platform..." : "Create owner account"}
            </button>
          </form>

          <p className="mt-5 text-center text-xs text-muted-foreground">
            No email verification is required. Owner registration is available only until the first platform account is created.
          </p>
        </section>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link href="/sign-in" className="font-medium text-violet-600 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
