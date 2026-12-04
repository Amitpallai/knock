"use client";

import { useState } from "react";

type OAuthScope = "profile:read" | "email:read";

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
  scopes: OAuthScope[];
};

const scopeDetails: Record<
  OAuthScope,
  { title: string; description: string; details: string[] }
> = {
  "profile:read": {
    title: "Read your profile",
    description: "Allow this application to access your basic profile information.",
    details: [
      "Your Knock user ID",
      "First and last name",
      "Username and profile image",
    ],
  },
  "email:read": {
    title: "Read your email address",
    description: "Allow this application to access your email information.",
    details: [
      "Your email address",
      "Email verification status",
    ],
  },
};

export default function OAuthConsentForm({
  params,
  applicationName,
  scopes,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function decide(decision: "approve" | "deny") {
    if (loading) return;

    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/v1/oauth/consent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...params,
          decision,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to process your choice.");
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
      <div className="w-full max-w-lg">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-xl font-bold shadow-lg shadow-violet-950/40">
            A
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Knock</h1>
          <p className="mt-2 text-sm text-zinc-400">
            Secure authorization
          </p>
        </div>

        <section className="rounded-2xl border border-white/10 bg-white/4 p-7 shadow-2xl shadow-black/30 sm:p-9">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-lg text-violet-300">
              A
            </div>
            <div className="min-w-0">
              <p className="text-xs text-zinc-500">APPLICATION REQUEST</p>
              <h2 className="truncate text-lg font-semibold">
                {applicationName}
              </h2>
            </div>
          </div>

          <h3 className="text-xl font-semibold">
            Authorize this application?
          </h3>
          <p className="mt-2 text-sm leading-6 text-zinc-400">
            This application wants to use your Knock account.
            Review the permissions below before continuing.
          </p>

          <div className="mt-6 rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-sm font-semibold">
              Requested permissions
            </p>

            {scopes.length === 0 ? (
              <p className="mt-3 text-sm leading-6 text-zinc-400">
                No additional profile or email permissions were requested.
                This authorization is for basic sign-in.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                {scopes.map((scope) => {
                  const detail = scopeDetails[scope];

                  return (
                    <div key={scope} className="flex gap-3">
                      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-violet-500/10 text-violet-300">
                        ✓
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{detail.title}</p>
                        <p className="mt-1 text-xs leading-5 text-zinc-400">
                          {detail.description}
                        </p>
                        <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-zinc-500">
                          {detail.details.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-5 rounded-xl border border-white/10 p-4">
            <p className="text-xs leading-5 text-zinc-400">
              By approving, you allow this application to receive an
              authorization token with the permissions listed above.
              You can deny this request if you do not recognize the
              application or do not want to share this information.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-3 text-sm text-red-300"
            >
              {error}
            </div>
          )}

          <div className="mt-7 grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={loading}
              onClick={() => decide("deny")}
              className="flex h-12 items-center justify-center rounded-xl border border-white/15 font-semibold transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Please wait..." : "Deny"}
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => decide("approve")}
              className="flex h-12 items-center justify-center rounded-xl bg-violet-600 font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Please wait..." : "Approve"}
            </button>
          </div>
        </section>

        <p className="mt-6 text-center text-xs text-zinc-600">
          Knock · Customer authorization
        </p>
      </div>
    </main>
  );
}