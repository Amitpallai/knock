"use client";

import { useState } from "react";

export default function MagicLinkVerification({ token }: { token: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function verify() {
    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/v1/oauth/passwordless/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "magic_link", token }),
      });
      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "This sign-in link is invalid or expired.");
        return;
      }

      if (result.mfaRequired === true) {
        if (typeof result.redirectTo !== "string") {
          setError("The multi-factor sign-in response was invalid.");
          return;
        }
        window.location.assign(result.redirectTo);
        return;
      }

      if (typeof result.redirectTo !== "string") {
        setError("The sign-in response was invalid.");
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
      <section className="w-full max-w-md rounded-2xl border border-white/10 bg-white/4 p-8 text-center shadow-2xl shadow-black/30">
        <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-bold">
          A
        </div>
        <h1 className="text-2xl font-semibold">Confirm your sign-in</h1>
        <p className="mt-3 text-sm leading-6 text-zinc-400">
          Continue only if you requested this sign-in link. It can be used once.
        </p>
        {error && (
          <p
            role="alert"
            className="mt-5 rounded-lg bg-red-500/10 p-3 text-sm text-red-300"
          >
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => void verify()}
          disabled={loading || !/^[A-Za-z0-9_-]{43}$/.test(token)}
          className="mt-7 flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? "Verifying..." : "Continue to Knock"}
        </button>
      </section>
    </main>
  );
}
