"use client";

import { useCallback, useEffect, useState } from "react";
import { Link2, LoaderCircle, Unlink } from "lucide-react";

type Provider = "google" | "github";

type LinkedAccount = {
  id: string;
  provider: Provider;
  providerEmail: string | null;
  createdAt: string | Date;
};

type Notice = {
  kind: "success" | "error";
  text: string;
};

const providers: {
  id: Provider;
  name: string;
  description: string;
}[] = [
  {
    id: "google",
    name: "Google",
    description: "Use your Google account to sign in.",
  },
  {
    id: "github",
    name: "GitHub",
    description: "Use your GitHub account to sign in.",
  },
];

const inputClass =
  "mt-2 h-10 w-full rounded-lg border border-white/10 bg-[#11111b] px-3 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60";

const buttonClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-white/[0.09] disabled:cursor-not-allowed disabled:opacity-50";

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function isTrustedAuthorizationUrl(value: unknown, provider: Provider) {
  if (typeof value !== "string") return false;

  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === (
        provider === "google" ? "accounts.google.com" : "github.com"
      ) &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

export default function SocialAccountsSettings() {
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [passwords, setPasswords] = useState<Record<Provider, string>>({
    google: "",
    github: "",
  });
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<Provider | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);

    try {
      const response = await fetch("/api/v1/auth/social-accounts", {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
      });

      const result = await readJson(response);

      if (!response.ok) {
        throw new Error(
          typeof result.error === "string"
            ? result.error
            : "Unable to load linked accounts.",
        );
      }

      setAccounts(
        Array.isArray(result.accounts)
          ? (result.accounts as LinkedAccount[])
          : [],
      );
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error
          ? error.message
          : "Unable to load linked accounts.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();

    const result = new URLSearchParams(window.location.search).get("social_link");
    const messages: Record<string, Notice> = {
      linked: { kind: "success", text: "Your social account has been linked." },
      already_linked: { kind: "error", text: "This provider is already linked to your account." },
      identity_conflict: { kind: "error", text: "This provider identity belongs to another account." },
      session_required: { kind: "error", text: "Your session changed. Sign in again and retry linking." },
      link_cancelled: { kind: "error", text: "The provider authorization was cancelled." },
      link_unavailable: { kind: "error", text: "The linking request expired or is unavailable. Please retry." },
      rate_limited: { kind: "error", text: "Too many attempts. Please try again later." },
      account_unavailable: { kind: "error", text: "Your account is unavailable." },
      link_failed: { kind: "error", text: "Unable to link this provider account." },
    };

    if (result && messages[result]) {
      setNotice(messages[result]);

      const url = new URL(window.location.href);
      url.searchParams.delete("social_link");
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    }
  }, [loadAccounts]);

  async function connect(provider: Provider) {
    const password = passwords[provider];

    if (!password) {
      setNotice({ kind: "error", text: "Enter your password to continue." });
      return;
    }

    setWorking(provider);
    setNotice(null);

    try {
      const response = await fetch(
        `/api/v1/auth/social-accounts/${provider}/start`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        },
      );

      const result = await readJson(response);

      if (!response.ok) {
        throw new Error(
          typeof result.error === "string"
            ? result.error
            : "Unable to start account linking.",
        );
      }

      if (!isTrustedAuthorizationUrl(result.authorizationUrl, provider)) {
        throw new Error("The provider returned an invalid authorization URL.");
      }

      window.location.assign(result.authorizationUrl as string);
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to connect account.",
      });
      setWorking(null);
    }
  }

  async function disconnect(provider: Provider) {
    const password = passwords[provider];

    if (!password) {
      setNotice({ kind: "error", text: "Enter your password to continue." });
      return;
    }

    if (!window.confirm(`Disconnect your ${provider === "google" ? "Google" : "GitHub"} account?`)) {
      return;
    }

    setWorking(provider);
    setNotice(null);

    try {
      const response = await fetch("/api/v1/auth/social-accounts/unlink", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, password }),
      });

      const result = await readJson(response);

      if (!response.ok) {
        throw new Error(
          typeof result.error === "string"
            ? result.error
            : "Unable to disconnect this account.",
        );
      }

      setPasswords((current) => ({ ...current, [provider]: "" }));
      setNotice({ kind: "success", text: `${provider === "google" ? "Google" : "GitHub"} has been disconnected.` });
      await loadAccounts();
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to disconnect account.",
      });
    } finally {
      setWorking(null);
    }
  }

  return (
    <section id="social-accounts" className="scroll-mt-6">
      <div className="mb-5">
        <p className="text-xs font-semibold tracking-[0.16em] text-violet-400">
          ACCOUNT SECURITY
        </p>
        <h2 className="mt-2 text-xl font-semibold tracking-tight text-white">
          Connected accounts
        </h2>
        <p className="mt-1 text-sm leading-6 text-zinc-400">
          Connect Google or GitHub to use those providers when signing in.
          Password confirmation is required for every change.
        </p>
      </div>

      {notice && (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`mb-4 rounded-xl border p-3 text-sm ${
            notice.kind === "error"
              ? "border-red-500/25 bg-red-500/[0.07] text-red-200"
              : "border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-200"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="space-y-4">
        {providers.map((provider) => {
          const linked = accounts.find(
            (account) => account.provider === provider.id,
          );
          const busy = working === provider.id;

          return (
            <article
              key={provider.id}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-200">
                    {provider.id === "github" ? (
                      <span className="text-sm font-bold tracking-tight">GH</span>
                    ) : (
                      <span className="text-lg font-bold">G</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-semibold text-white">{provider.name}</h3>
                    <p className="mt-1 text-sm text-zinc-400">
                      {linked
                        ? `Connected${linked.providerEmail ? ` as ${linked.providerEmail}` : ""}`
                        : provider.description}
                    </p>
                  </div>
                </div>

                <span className={`rounded-full border px-3 py-1 text-xs ${
                  linked
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                    : "border-white/10 bg-white/[0.04] text-zinc-400"
                }`}>
                  {loading ? "Loading" : linked ? "Connected" : "Not connected"}
                </span>
              </div>

              <div className="mt-4">
                <label className="block text-xs font-medium text-zinc-400">
                  Confirm your Knock password
                  <input
                    type="password"
                    autoComplete="current-password"
                    className={inputClass}
                    value={passwords[provider.id]}
                    onChange={(event) =>
                      setPasswords((current) => ({
                        ...current,
                        [provider.id]: event.target.value,
                      }))
                    }
                    placeholder="Your password"
                    disabled={loading || busy}
                  />
                </label>

                <div className="mt-4 flex flex-wrap gap-2">
                  {linked ? (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={loading || busy || !passwords[provider.id]}
                      onClick={() => void disconnect(provider.id)}
                    >
                      {busy ? (
                        <LoaderCircle className="size-4 animate-spin" />
                      ) : (
                        <Unlink className="size-4" />
                      )}
                      Disconnect {provider.name}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={loading || busy || !passwords[provider.id]}
                      onClick={() => void connect(provider.id)}
                    >
                      {busy ? (
                        <LoaderCircle className="size-4 animate-spin" />
                      ) : (
                        <Link2 className="size-4" />
                      )}
                      Connect {provider.name}
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}