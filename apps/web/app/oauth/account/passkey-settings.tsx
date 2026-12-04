"use client";

import { useCallback, useEffect, useState } from "react";
import { startRegistration } from "@simplewebauthn/browser";
import { Fingerprint, KeyRound, LoaderCircle, Trash2 } from "lucide-react";

type Passkey = {
  id: string;
  name: string;
  deviceType: string;
  backedUp: boolean;
  createdAt: string | Date;
  lastUsedAt: string | Date | null;
};

type ApiResult = {
  error?: string;
  passkeys?: Passkey[];
  passkey?: Passkey;
  requestId?: string;
  options?: Parameters<typeof startRegistration>[0]["optionsJSON"];
};

export default function PasskeySettings() {
  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const loadPasskeys = useCallback(async () => {
    setLoading(true);

    try {
      const response = await fetch("/api/v1/auth/passkeys", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const result = (await response.json()) as ApiResult;

      if (!response.ok || !result.passkeys) {
        throw new Error(result.error || "Unable to load your passkeys.");
      }

      setPasskeys(result.passkeys);
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to load your passkeys.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  async function addPasskey() {
    setAdding(true);
    setNotice(null);

    try {
      const optionsResponse = await fetch(
        "/api/v1/auth/passkeys/register/options",
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      const optionsResult = (await optionsResponse.json()) as ApiResult;

      if (
        !optionsResponse.ok ||
        !optionsResult.options ||
        !optionsResult.requestId
      ) {
        throw new Error(
          optionsResult.error || "Unable to start passkey registration.",
        );
      }

      const registration = await startRegistration({
        optionsJSON: optionsResult.options,
      });
      const response = await fetch("/api/v1/auth/passkeys/register/verify", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: optionsResult.requestId,
          name: name.trim() || undefined,
          response: registration,
        }),
      });
      const result = (await response.json()) as ApiResult;

      if (!response.ok || !result.passkey) {
        throw new Error(result.error || "Unable to register this passkey.");
      }

      setName("");
      setNotice({ kind: "success", text: "Passkey added to your account." });
      await loadPasskeys();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error && error.name === "NotAllowedError"
            ? "Passkey registration was cancelled."
            : error instanceof Error
              ? error.message
              : "Unable to register this passkey.",
      });
    } finally {
      setAdding(false);
    }
  }

  async function removePasskey(passkey: Passkey) {
    if (!window.confirm(`Remove "${passkey.name}" from your account?`)) {
      return;
    }

    setRemovingId(passkey.id);
    setNotice(null);

    try {
      const response = await fetch(
        `/api/v1/auth/passkeys/${encodeURIComponent(passkey.id)}`,
        {
          method: "DELETE",
          credentials: "same-origin",
        },
      );
      const result = (await response.json()) as ApiResult;

      if (!response.ok) {
        throw new Error(result.error || "Unable to remove this passkey.");
      }

      setNotice({ kind: "success", text: "Passkey removed." });
      await loadPasskeys();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to remove this passkey.",
      });
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <section id="passkeys" className="scroll-mt-6">
      <div className="mb-5">
        <p className="text-xs font-semibold tracking-[0.18em] text-violet-300">
          ACCOUNT SECURITY
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-white">Passkeys</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
          Use a device or security key to sign in without a password. Passkeys
          require user verification and are bound to this Knock domain.
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-7">
        {loading ? (
          <div className="flex items-center gap-3 py-5 text-sm text-zinc-400">
            <LoaderCircle className="size-4 animate-spin" />
            Loading passkeys...
          </div>
        ) : passkeys.length === 0 ? (
          <p className="py-2 text-sm text-zinc-400">
            No passkeys are registered for this account.
          </p>
        ) : (
          <ul className="divide-y divide-white/10">
            {passkeys.map((passkey) => (
              <li
                key={passkey.id}
                className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-3">
                  <div className="flex size-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-violet-200">
                    <Fingerprint className="size-5" />
                  </div>
                  <div>
                    <p className="font-medium text-white">{passkey.name}</p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Added {new Date(passkey.createdAt).toLocaleDateString()}
                      {passkey.backedUp
                        ? " · Synced passkey"
                        : " · Device-bound"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void removePasskey(passkey)}
                  disabled={removingId !== null}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-500/25 bg-red-500/[0.08] px-3 py-2 text-sm text-red-200 transition hover:bg-red-500/[0.15] disabled:opacity-50"
                >
                  {removingId === passkey.id ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Trash2 className="size-4" />
                  )}
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-6 flex flex-col gap-3 border-t border-white/10 pt-5 sm:flex-row">
          <input
            type="text"
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Passkey name (optional)"
            className="h-11 flex-1 rounded-lg border border-white/10 bg-[#11111b] px-3 text-sm text-white outline-none placeholder:text-zinc-600 focus:border-violet-500"
            disabled={adding}
          />
          <button
            type="button"
            onClick={() => void addPasskey()}
            disabled={adding || loading}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {adding ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <KeyRound className="size-4" />
            )}
            {adding ? "Waiting for device..." : "Add a passkey"}
          </button>
        </div>

        {notice && (
          <p
            role={notice.kind === "error" ? "alert" : "status"}
            className={`mt-4 rounded-lg p-3 text-sm ${
              notice.kind === "error"
                ? "bg-red-500/10 text-red-300"
                : "bg-emerald-500/10 text-emerald-200"
            }`}
          >
            {notice.text}
          </p>
        )}
      </div>
    </section>
  );
}
