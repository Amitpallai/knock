"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  CheckCircle2,
  Copy,
  LoaderCircle,
  QrCode,
  ShieldCheck,
  ShieldX,
} from "lucide-react";

type MfaStatus = {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
};

type Enrollment = {
  secret: string;
  otpauthUrl: string;
  expiresAt: string | Date;
};

type ApiResponse = {
  error?: string;
  message?: string;
  mfa?: MfaStatus;
  enrollment?: Enrollment;
  enabled?: boolean;
  recoveryCodes?: string[];
};

const inputClass =
  "w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-violet-400/60 focus:ring-2 focus:ring-violet-500/10";

const primaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-violet-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50";

const secondaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50";

export default function MfaSettings() {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [managementPassword, setManagementPassword] = useState("");
  const [managementCode, setManagementCode] = useState("");
  const [managing, setManaging] = useState<"disable" | "regenerate" | null>(null);
  const [code, setCode] = useState("");
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [notice, setNotice] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);

    try {
      const response = await fetch("/api/v1/auth/mfa", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });

      const result = (await response.json()) as ApiResponse;

      if (!response.ok || !result.mfa) {
        throw new Error(result.error || "Unable to load MFA status.");
      }

      setStatus(result.mfa);
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to load MFA status.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    let cancelled = false;

    if (!enrollment?.otpauthUrl) {
      setQrDataUrl(null);
      return;
    }

    QRCode.toDataURL(enrollment.otpauthUrl, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: "M",
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setNotice({
            kind: "error",
            text: "Could not generate the QR code. Use the manual setup key instead.",
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [enrollment]);

  async function startEnrollment() {
    setStarting(true);
    setNotice(null);
    setRecoveryCodes([]);
    setCode("");

    try {
      const response = await fetch("/api/v1/auth/mfa/enroll", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });

      const result = (await response.json()) as ApiResponse;

      if (!response.ok || !result.enrollment) {
        throw new Error(result.error || "Unable to start MFA enrollment.");
      }

      setEnrollment(result.enrollment);
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Unable to start MFA enrollment.",
      });
    } finally {
      setStarting(false);
    }
  }

  async function confirmEnrollment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!/^\d{6}$/.test(code)) {
      setNotice({ kind: "error", text: "Enter a valid six-digit code." });
      return;
    }

    setConfirming(true);
    setNotice(null);

    try {
      const response = await fetch("/api/v1/auth/mfa/confirm", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });

      const result = (await response.json()) as ApiResponse;

      if (!response.ok || !result.enabled || !result.recoveryCodes) {
        throw new Error(result.error || "MFA confirmation failed.");
      }

      setRecoveryCodes(result.recoveryCodes);
      setEnrollment(null);
      setCode("");
      setNotice({
        kind: "success",
        text: "Multi-factor authentication is now enabled.",
      });

      await loadStatus();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "MFA confirmation failed.",
      });
    } finally {
      setConfirming(false);
    }
  }

  async function manageMfa(action: "disable" | "regenerate") {
    if (!managementPassword) {
      setNotice({ kind: "error", text: "Enter your account password." });
      return;
    }

    if (!managementCode.trim()) {
      setNotice({
        kind: "error",
        text: "Enter your current authenticator or recovery code.",
      });
      return;
    }

    setManaging(action);
    setNotice(null);

    try {
      const endpoint =
        action === "disable"
          ? "/api/v1/auth/mfa/disable"
          : "/api/v1/auth/mfa/recovery-codes/regenerate";

      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: managementPassword,
          code: managementCode.trim(),
        }),
      });

      const result = (await response.json()) as ApiResponse;

      if (!response.ok) {
        throw new Error(result.error || "MFA management action failed.");
      }

      setManagementPassword("");
      setManagementCode("");

      if (action === "disable") {
        setRecoveryCodes([]);
        setEnrollment(null);
        setNotice({
          kind: "success",
          text: "Multi-factor authentication has been disabled.",
        });
      } else {
        if (!result.recoveryCodes?.length) {
          throw new Error("The server did not return recovery codes.");
        }

        setRecoveryCodes(result.recoveryCodes);
        setNotice({
          kind: "success",
          text: "New recovery codes generated. Previous recovery codes are no longer valid.",
        });
      }

      await loadStatus();
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "MFA management action failed.",
      });
    } finally {
      setManaging(null);
    }
  }
  async function copyRecoveryCodes() {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setNotice({
        kind: "success",
        text: "Recovery codes copied to your clipboard.",
      });
    } catch {
      setNotice({
        kind: "error",
        text: "Clipboard access failed. Copy the codes manually.",
      });
    }
  }

  return (
    <section id="mfa" className="scroll-mt-6">
      <div className="mb-5">
        <p className="text-xs font-semibold tracking-[0.18em] text-violet-300">
          ACCOUNT SECURITY
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-white">
          Multi-factor authentication
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
          Add an authenticator app as a second layer of protection for your
          customer account.
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-7">
        {loading ? (
          <div className="flex items-center gap-3 py-5 text-sm text-zinc-400">
            <LoaderCircle className="size-4 animate-spin" />
            Loading MFA status...
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex size-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04]">
                {status?.enabled ? (
                  <ShieldCheck className="size-5 text-emerald-300" />
                ) : (
                  <ShieldX className="size-5 text-zinc-400" />
                )}
              </div>
              <div>
                <p className="font-medium text-white">
                  {status?.enabled ? "MFA is enabled" : "MFA is not enabled"}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {status?.enabled
                    ? `${status.recoveryCodesRemaining} unused recovery codes remaining`
                    : "Use an authenticator app to protect your account."}
                </p>
              </div>
            </div>

            {!status?.enabled && !enrollment && (
              <button
                type="button"
                className={primaryButton}
                onClick={startEnrollment}
                disabled={starting}
              >
                {starting ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <ShieldCheck className="size-4" />
                )}
                {starting ? "Preparing..." : "Set up MFA"}
              </button>
            )}
          </div>
        )}

        {status?.enabled && !loading && (
          <div className="mt-6 space-y-4 border-t border-white/10 pt-6">
            <div>
              <h3 className="font-semibold text-white">
                Manage multi-factor authentication
              </h3>
              <p className="mt-1 text-sm leading-6 text-zinc-400">
                Both actions require your account password and a current
                authenticator code or unused recovery code.
              </p>
            </div>

            <div className="grid max-w-xl gap-4">
              <label className="block text-sm font-medium text-zinc-300">
                Account password
                <input
                  type="password"
                  className={`${inputClass} mt-2`}
                  value={managementPassword}
                  onChange={(event) => setManagementPassword(event.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter your account password"
                  maxLength={1024}
                  disabled={managing !== null}
                />
              </label>

              <label className="block text-sm font-medium text-zinc-300">
                Authenticator or recovery code
                <input
                  type="text"
                  className={`${inputClass} mt-2`}
                  value={managementCode}
                  onChange={(event) =>
                    setManagementCode(event.target.value.slice(0, 128))
                  }
                  autoComplete="one-time-code"
                  placeholder="Enter your current code"
                  maxLength={128}
                  disabled={managing !== null}
                />
              </label>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  className={secondaryButton}
                  onClick={() => void manageMfa("regenerate")}
                  disabled={managing !== null}
                >
                  {managing === "regenerate" && (
                    <LoaderCircle className="size-4 animate-spin" />
                  )}
                  {managing === "regenerate"
                    ? "Regenerating..."
                    : "Regenerate recovery codes"}
                </button>

                <button
                  type="button"
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-500/25 bg-red-500/[0.08] px-4 py-2.5 text-sm font-medium text-red-200 transition hover:bg-red-500/[0.15] disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => {
                    if (
                      window.confirm(
                        "Disable multi-factor authentication for this account? You will no longer need an authenticator code to sign in.",
                      )
                    ) {
                      void manageMfa("disable");
                    }
                  }}
                  disabled={managing !== null}
                >
                  {managing === "disable" && (
                    <LoaderCircle className="size-4 animate-spin" />
                  )}
                  {managing === "disable" ? "Disabling..." : "Disable MFA"}
                </button>
              </div>
            </div>
          </div>
        )}
        {notice && (
          <div
            role="status"
            className={`mt-5 flex items-start gap-2 rounded-xl border p-3 text-sm ${
              notice.kind === "error"
                ? "border-red-500/20 bg-red-500/[0.06] text-red-200"
                : "border-emerald-500/20 bg-emerald-500/[0.06] text-emerald-200"
            }`}
          >
            {notice.kind === "success" && (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        {enrollment && (
          <div className="mt-7 space-y-6 border-t border-white/10 pt-6">
            <div>
              <h3 className="font-semibold text-white">
                1. Scan this QR code
              </h3>
              <p className="mt-1 text-sm text-zinc-400">
                Open an authenticator app, such as Google Authenticator,
                Microsoft Authenticator, or 1Password, and scan this code.
              </p>
            </div>

            <div className="flex flex-col items-center gap-4 rounded-xl border border-white/10 bg-black/20 p-5">
              {qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrDataUrl}
                  alt="Authenticator enrollment QR code"
                  className="size-60 rounded-lg bg-white p-2"
                />
              ) : (
                <div className="flex size-60 items-center justify-center text-zinc-400">
                  <QrCode className="size-10 animate-pulse" />
                </div>
              )}

              <div className="w-full max-w-md">
                <p className="text-xs font-medium text-zinc-400">
                  Or enter this setup key manually
                </p>
                <code className="mt-2 block break-all rounded-lg border border-white/10 bg-white/[0.04] p-3 text-sm text-violet-200">
                  {enrollment.secret}
                </code>
                <p className="mt-2 text-xs text-amber-300">
                  Keep this key private. Anyone with it can generate your
                  authentication codes.
                </p>
              </div>
            </div>

            <form onSubmit={confirmEnrollment} className="space-y-4">
              <div>
                <h3 className="font-semibold text-white">
                  2. Verify your authenticator
                </h3>
                <p className="mt-1 text-sm text-zinc-400">
                  Enter the current six-digit code shown in your authenticator
                  app.
                </p>
              </div>

              <label className="block max-w-xs text-sm font-medium text-zinc-300">
                Authentication code
                <input
                  className={`${inputClass} mt-2 text-center text-lg tracking-[0.35em]`}
                  value={code}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                  maxLength={6}
                  disabled={confirming}
                />
              </label>

              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  className={primaryButton}
                  disabled={confirming || code.length !== 6}
                >
                  {confirming && (
                    <LoaderCircle className="size-4 animate-spin" />
                  )}
                  {confirming ? "Verifying..." : "Verify and enable"}
                </button>
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={confirming}
                  onClick={() => {
                    setEnrollment(null);
                    setCode("");
                    setNotice(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}

        {recoveryCodes.length > 0 && (
          <div className="mt-7 space-y-4 border-t border-white/10 pt-6">
            <div>
              <h3 className="font-semibold text-white">
                Save your recovery codes
              </h3>
              <p className="mt-1 text-sm leading-6 text-amber-200">
                These codes are shown only once. Store them somewhere secure.
                Each code can be used only once.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-black/20 p-4 sm:grid-cols-2">
              {recoveryCodes.map((recoveryCode) => (
                <code
                  key={recoveryCode}
                  className="rounded-lg bg-white/[0.04] px-3 py-2 text-center text-sm tracking-wider text-zinc-200"
                >
                  {recoveryCode}
                </code>
              ))}
            </div>

            <button
              type="button"
              className={secondaryButton}
              onClick={copyRecoveryCodes}
            >
              <Copy className="size-4" />
              Copy recovery codes
            </button>

            <button
              type="button"
              className={primaryButton}
              onClick={() => setRecoveryCodes([])}
            >
              I have saved my recovery codes
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
