"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";

type Customer = {
  id: string;
  email: string | null;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  emailVerifiedAt: string | null;
  disabledAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type Session = {
  id: string;
  createdAt: string;
  lastActiveAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
  ipAddress: string | null;
  userAgent: string | null;
};

type AuditEvent = {
  id: string;
  action: string;
  actorUserId: string | null;
  actorPlatformUserId: string | null;
  metadata: unknown;
  createdAt: string;
};

type Impersonation = {
  id: string;
  expiresAt: string;
};

type Props = {
  userId: string;
  environmentId: string;
  role: string | null;
};

const box =
  "rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/3 dark:shadow-none";
const field =
  "h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus:border-violet-500 dark:border-white/10 dark:bg-[#151521] dark:text-white";
const button =
  "inline-flex h-9 items-center justify-center rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/5";

function showDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

export default function CustomerUserDetail({
  userId,
  environmentId,
  role,
}: Props) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [profile, setProfile] = useState({
    firstName: "",
    lastName: "",
    username: "",
    imageUrl: "",
  });
  const [reason, setReason] = useState("");
  const [impersonation, setImpersonation] = useState<Impersonation | null>(null);
  const [accessToken, setAccessToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const baseUrl = useMemo(
    () =>
      `/api/v1/platform/environments/${encodeURIComponent(environmentId)}/users/${encodeURIComponent(userId)}`,
    [environmentId, userId],
  );

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!environmentId || !userId) {
      setError("A customer environment is required.");
      return;
    }

    setError("");
    try {
      const [detailResponse, activityResponse] = await Promise.all([
        fetch(baseUrl, { cache: "no-store", signal }),
        fetch(`${baseUrl}/activity`, { cache: "no-store", signal }),
      ]);
      const [detail, activity] = await Promise.all([
        detailResponse.json(),
        activityResponse.json(),
      ]);
      if (!detailResponse.ok) {
        throw new Error(detail.error || "Unable to load customer account.");
      }
      if (!activityResponse.ok) {
        throw new Error(activity.error || "Unable to load account activity.");
      }

      setCustomer(detail);
      setProfile({
        firstName: detail.firstName ?? "",
        lastName: detail.lastName ?? "",
        username: detail.username ?? "",
        imageUrl: detail.imageUrl ?? "",
      });
      setSessions(activity.sessions ?? []);
      setEvents(activity.events ?? []);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setError(
        caught instanceof Error ? caught.message : "Unable to load customer account.",
      );
    }
  }, [baseUrl, environmentId, userId]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function sendAction(
    action: string,
    extra: Record<string, string> = {},
  ): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`${baseUrl}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Unable to complete account action.");
      }
      setNotice("Action completed.");
      await load();
      return result;
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to complete account action.",
      );
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(baseUrl, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: profile.firstName || null,
          lastName: profile.lastName || null,
          username: profile.username || null,
          imageUrl: profile.imageUrl || null,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Unable to update customer profile.");
      }
      setCustomer(result);
      setNotice("Customer profile updated.");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to update customer profile.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function scheduleDeletion() {
    if (
      !customer ||
      !window.confirm(
        `Schedule ${customer.email ?? customer.id} for deletion? Data is retained for 30 days.`,
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(baseUrl, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Unable to schedule account deletion.");
      }
      setNotice("Account deletion scheduled. It can be restored for 30 days.");
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to schedule account deletion.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function beginImpersonation() {
    if (!window.confirm("Start read-only impersonation of this customer?")) return;
    const result = await sendAction("impersonation_start", { reason });
    if (
      result &&
      typeof result.accessToken === "string" &&
      result.impersonation &&
      typeof result.impersonation === "object" &&
      "id" in result.impersonation &&
      typeof result.impersonation.id === "string" &&
      "expiresAt" in result.impersonation &&
      typeof result.impersonation.expiresAt === "string"
    ) {
      setAccessToken(result.accessToken);
      setImpersonation({
        id: result.impersonation.id,
        expiresAt: result.impersonation.expiresAt,
      });
      setReason("");
    }
  }

  async function renewImpersonation() {
    if (!impersonation) return;
    const result = await sendAction("impersonation_token", {
      impersonationId: impersonation.id,
    });
    if (result && typeof result.accessToken === "string") {
      setAccessToken(result.accessToken);
    }
  }

  async function endImpersonation() {
    if (!impersonation) return;
    const result = await sendAction("impersonation_end", {
      impersonationId: impersonation.id,
    });
    if (result) {
      setImpersonation(null);
      setAccessToken("");
    }
  }

  async function copyImpersonationToken() {
    try {
      await navigator.clipboard.writeText(accessToken);
      setNotice("Short-lived impersonation token copied.");
    } catch {
      setError("Unable to copy the impersonation token.");
    }
  }

  const timeline = [
    ...events.map((event) => ({
      id: event.id,
      at: event.createdAt,
      label: event.action.replaceAll("_", " "),
      detail: [
        event.actorPlatformUserId
          ? `Admin ${event.actorPlatformUserId}`
          : `Customer ${event.actorUserId ?? "system"}`,
        event.metadata ? JSON.stringify(event.metadata) : "",
      ].filter(Boolean).join(" · "),
    })),
    ...sessions.map((session) => ({
      id: session.id,
      at: session.createdAt,
      label: "session created",
      detail: [session.ipAddress, session.userAgent].filter(Boolean).join(" · "),
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  if (!environmentId) {
    return <p role="alert">Missing environment selection.</p>;
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 text-zinc-900 dark:text-zinc-100 md:px-8">
      <header className="space-y-2">
        <Link
          href={`/dashboard/users?environmentId=${encodeURIComponent(environmentId)}`}
          className="text-sm text-violet-700 hover:underline dark:text-violet-300"
        >
          ← Customer directory
        </Link>
        <h1 className="text-3xl font-bold">Customer details</h1>
        <p className="font-mono text-xs text-zinc-500">{userId}</p>
      </header>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{notice}</p>}

      {!customer ? (
        <section className={box} aria-busy="true">Loading customer account…</section>
      ) : (
        <>
          <section className={box}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold">
                  {[customer.firstName, customer.lastName].filter(Boolean).join(" ") ||
                    customer.username ||
                    customer.email ||
                    customer.id}
                </h2>
                <p className="mt-1 text-sm text-zinc-500">{customer.email ?? "No email address"}</p>
                <p className="mt-3 text-xs text-zinc-500">
                  {customer.deletedAt
                    ? `Deleted ${showDate(customer.deletedAt)} · purge after ${showDate(new Date(new Date(customer.deletedAt).getTime() + 30 * 86400000).toISOString())}`
                    : customer.disabledAt
                      ? "Disabled"
                      : "Active"}
                  {" · "}
                  {customer.emailVerifiedAt ? "Email verified" : "Email unverified"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!customer.deletedAt && (
                  <>
                    <button
                      type="button"
                      className={button}
                      disabled={busy || Boolean(customer.disabledAt)}
                      onClick={() => void sendAction("password_reset")}
                    >
                      Send password reset
                    </button>
                    <button
                      type="button"
                      className={button}
                      disabled={
                        busy ||
                        Boolean(customer.emailVerifiedAt) ||
                        Boolean(customer.disabledAt)
                      }
                      onClick={() => void sendAction("email_verification_resend")}
                    >
                      Resend verification
                    </button>
                    <button
                      type="button"
                      className={button}
                      disabled={busy || (!customer.email && !customer.emailVerifiedAt)}
                      onClick={() =>
                        void sendAction(
                          customer.emailVerifiedAt ? "email_unverified" : "email_verified",
                        )
                      }
                    >
                      {customer.emailVerifiedAt ? "Revoke verification" : "Mark verified"}
                    </button>
                    <button type="button" className={button} disabled={busy} onClick={() => void scheduleDeletion()}>
                      Schedule deletion
                    </button>
                  </>
                )}
                {customer.deletedAt && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => void sendAction("restore")}
                  >
                    Restore account
                  </button>
                )}
              </div>
            </div>
          </section>

          <section className={box}>
            <h2 className="mb-4 text-lg font-semibold">Admin profile management</h2>
            <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2">
              {([
                ["firstName", "First name"],
                ["lastName", "Last name"],
                ["username", "Username"],
                ["imageUrl", "Profile image URL"],
              ] as const).map(([key, title]) => (
                <label key={key} className="space-y-1.5 text-sm font-medium">
                  {title}
                  <input
                    className={field}
                    value={profile[key]}
                    maxLength={
                      key === "imageUrl" ? 2048 : key === "username" ? 30 : 100
                    }
                    onChange={(event) =>
                      setProfile((current) => ({ ...current, [key]: event.target.value }))
                    }
                    disabled={busy || Boolean(customer.deletedAt)}
                  />
                </label>
              ))}
              <div className="sm:col-span-2">
                <button className={button} disabled={busy || Boolean(customer.deletedAt)}>
                  Save profile
                </button>
              </div>
            </form>
          </section>

          {role === "OWNER" && !customer.deletedAt && !customer.disabledAt && (
            <section className={box}>
              <h2 className="text-lg font-semibold">Read-only impersonation</h2>
              <p className="mt-1 text-sm text-zinc-500">
                Owner-only. Access is limited to profile:read and expires within 15 minutes.
              </p>
              {!impersonation ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  <input
                    className={`${field} min-w-64 flex-1`}
                    aria-label="Impersonation reason"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    minLength={10}
                    maxLength={500}
                    placeholder="Reason (at least 10 characters)"
                  />
                  <button
                    type="button"
                    className={button}
                    disabled={busy || reason.trim().length < 10}
                    onClick={() => void beginImpersonation()}
                  >
                    Start session
                  </button>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <p className="text-sm">Expires {showDate(impersonation.expiresAt)}</p>
                  <textarea
                    className={`${field} h-24 resize-y font-mono text-xs`}
                    readOnly
                    value={accessToken}
                    aria-label="Short-lived impersonation access token"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={button}
                      disabled={busy}
                      onClick={() => void copyImpersonationToken()}
                    >
                      Copy token
                    </button>
                    <button type="button" className={button} disabled={busy} onClick={() => void renewImpersonation()}>
                      Renew short-lived token
                    </button>
                    <button type="button" className={button} disabled={busy} onClick={() => void endImpersonation()}>
                      End session
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          <section className={box}>
            <h2 className="mb-4 text-lg font-semibold">Login history and security events</h2>
            {timeline.length === 0 ? (
              <p className="text-sm text-zinc-500">No recent sign-ins or admin security events.</p>
            ) : (
              <ol className="divide-y divide-zinc-200 dark:divide-white/10">
                {timeline.slice(0, 100).map((item) => (
                  <li key={`${item.id}-${item.label}`} className="py-3">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="text-sm font-medium capitalize">{item.label}</span>
                      <time className="text-xs text-zinc-500">{showDate(item.at)}</time>
                    </div>
                    {item.detail && <p className="mt-1 break-all text-xs text-zinc-500">{item.detail}</p>}
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className={box}>
            <h2 className="mb-4 text-lg font-semibold">Login sessions</h2>
            <div className="space-y-3">
              {sessions.map((session) => (
                <article key={session.id} className="rounded-lg border border-zinc-200 p-3 text-sm dark:border-white/10">
                  <p className="font-medium">
                    {session.revokedAt
                      ? "Revoked"
                      : Date.parse(session.expiresAt) <= Date.now()
                        ? "Expired"
                        : "Active"}
                    {" · "}created {showDate(session.createdAt)}
                  </p>
                  <p className="mt-1 break-all text-xs text-zinc-500">
                    {[session.ipAddress, session.userAgent].filter(Boolean).join(" · ") || session.id}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Last active {showDate(session.lastActiveAt)} · expires {showDate(session.expiresAt)}
                  </p>
                </article>
              ))}
              {sessions.length === 0 && <p className="text-sm text-zinc-500">No recorded sessions.</p>}
            </div>
          </section>
        </>
      )}
    </main>
  );
}
