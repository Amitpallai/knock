"use client";

import MfaSettings from "./mfa-settings";
import PasskeySettings from "./passkey-settings";
import SocialAccountsSettings from "./social-accounts-settings";
import OrganizationSettings from "./organization-settings";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock3,
  Laptop,
  LoaderCircle,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserRound,
  XCircle,
} from "lucide-react";

type CustomerProfile = {
  id: string;
  email: string | null;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  emailVerifiedAt: string | Date | null;
  createdAt: string | Date;
  updatedAt: string | Date;
};

type CustomerSession = {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string | Date;
  lastActiveAt: string | Date | null;
  expiresAt: string | Date;
  isCurrent: boolean;
};

type ApiResult = {
  error?: string;
  code?: string;
  message?: string;
  user?: CustomerProfile;
  sessions?: CustomerSession[];
  revokedCount?: number;
  currentSessionRevoked?: boolean;
};

type Notice = {
  kind: "success" | "error";
  text: string;
};

const inputClass =
  "mt-2 h-11 w-full rounded-lg border border-white/10 bg-[#11111b] px-3 text-sm text-white outline-none transition placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 disabled:opacity-60";

const primaryButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50";

const secondaryButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-50";

const dangerButton =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-300 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50";

function formatDate(value: string | Date | null | undefined) {
  if (!value) return "Not available";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Not available";

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function getDeviceLabel(userAgent: string | null) {
  if (!userAgent) return "Unknown device";

  const value = userAgent.toLowerCase();

  let browser = "Browser";
  if (value.includes("edg/")) browser = "Microsoft Edge";
  else if (value.includes("firefox/")) browser = "Firefox";
  else if (value.includes("chrome/")) browser = "Chrome";
  else if (value.includes("safari/") && !value.includes("chrome/")) browser = "Safari";

  let platform = "Unknown platform";
  if (value.includes("windows")) platform = "Windows";
  else if (value.includes("macintosh") || value.includes("mac os")) platform = "macOS";
  else if (value.includes("android")) platform = "Android";
  else if (value.includes("iphone") || value.includes("ipad")) platform = "iOS";
  else if (value.includes("linux")) platform = "Linux";

  return `${browser} on ${platform}`;
}

function DeviceIcon({ userAgent }: { userAgent: string | null }) {
  const value = userAgent?.toLowerCase() ?? "";

  if (
    value.includes("android") ||
    value.includes("iphone") ||
    value.includes("ipad")
  ) {
    return <Smartphone className="size-5" />;
  }

  if (value.includes("windows") || value.includes("macintosh") || value.includes("linux")) {
    return <Laptop className="size-5" />;
  }

  return <Monitor className="size-5" />;
}

function getInitials(profile: CustomerProfile | null) {
  const first = profile?.firstName?.trim().charAt(0) ?? "";
  const last = profile?.lastName?.trim().charAt(0) ?? "";

  if (first || last) return `${first}${last}`.toUpperCase();

  return (profile?.email?.charAt(0) ?? "U").toUpperCase();
}

async function readResponse(response: Response): Promise<ApiResult> {
  try {
    return (await response.json()) as ApiResult;
  } catch {
    return {};
  }
}

function SectionHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <div className="mb-5">
      <p className="text-xs font-semibold tracking-[0.16em] text-violet-400">
        {eyebrow}
      </p>
      <h2 className="mt-2 text-xl font-semibold tracking-tight text-white">
        {title}
      </h2>
      <p className="mt-1 text-sm leading-6 text-zinc-400">{description}</p>
    </div>
  );
}

export default function AccountPortal() {
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [sessions, setSessions] = useState<CustomerSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [deleted, setDeleted] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [username, setUsername] = useState("");
  const [imageUrl, setImageUrl] = useState("");

  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");

  const activeSessionCount = sessions.length;
  const currentSession = useMemo(
    () => sessions.find((session) => session.isCurrent) ?? null,
    [sessions],
  );

  const applyProfile = useCallback((user: CustomerProfile) => {
    setProfile(user);
    setFirstName(user.firstName ?? "");
    setLastName(user.lastName ?? "");
    setUsername(user.username ?? "");
    setImageUrl(user.imageUrl ?? "");
  }, []);

  const loadAccount = useCallback(async () => {
    setLoading(true);
    setNotice(null);

    try {
      const [profileResponse, sessionsResponse] = await Promise.all([
        fetch("/api/v1/auth/me", {
          method: "GET",
          cache: "no-store",
          credentials: "same-origin",
        }),
        fetch("/api/v1/auth/sessions", {
          method: "GET",
          cache: "no-store",
          credentials: "same-origin",
        }),
      ]);

      const [profileResult, sessionsResult] = await Promise.all([
        readResponse(profileResponse),
        readResponse(sessionsResponse),
      ]);

      if (
        profileResponse.status === 401 ||
        sessionsResponse.status === 401
      ) {
        setSignedOut(true);
        setProfile(null);
        setSessions([]);
        return;
      }

      if (!profileResponse.ok) {
        throw new Error(profileResult.error || "Unable to load your profile.");
      }

      if (!sessionsResponse.ok) {
        throw new Error(sessionsResult.error || "Unable to load your sessions.");
      }

      if (!profileResult.user) {
        throw new Error("The profile response was incomplete.");
      }

      applyProfile(profileResult.user);
      setSessions(sessionsResult.sessions ?? []);
      setSignedOut(false);
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to load your account.",
      });
    } finally {
      setLoading(false);
    }
  }, [applyProfile]);

  useEffect(() => {
    void loadAccount();
  }, [loadAccount]);

  async function handleProfileSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);

    if (username.trim() && !/^[a-zA-Z0-9_-]{3,30}$/.test(username.trim())) {
      setNotice({
        kind: "error",
        text: "Username must be 3â€“30 characters and contain only letters, numbers, underscores, or hyphens.",
      });
      return;
    }

    if (imageUrl.trim()) {
      try {
        const parsed = new URL(imageUrl.trim());
        if (parsed.protocol !== "https:") {
          throw new Error("Image URL must use HTTPS.");
        }
      } catch {
        setNotice({
          kind: "error",
          text: "Enter a valid HTTPS profile image URL, or leave it empty.",
        });
        return;
      }
    }

    setSaving(true);

    try {
      const response = await fetch("/api/v1/auth/me", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: firstName.trim() || null,
          lastName: lastName.trim() || null,
          username: username.trim() || null,
          imageUrl: imageUrl.trim() || null,
        }),
      });

      const result = await readResponse(response);

      if (!response.ok) {
        throw new Error(
          result.code === "USERNAME_TAKEN"
            ? "That username is already in use."
            : result.error || "Unable to save your profile.",
        );
      }

      if (result.user) applyProfile(result.user);

      setNotice({
        kind: "success",
        text: "Your profile has been updated.",
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to save your profile.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleRevokeSession(session: CustomerSession) {
    const isCurrent = session.isCurrent;

    const confirmed = window.confirm(
      isCurrent
        ? "Revoke this session? You will be signed out of this browser."
        : "Revoke this device session? It will no longer be able to access this account.",
    );

    if (!confirmed) return;

    setNotice(null);
    setRevokingId(session.id);

    try {
      const response = await fetch(
        `/api/v1/auth/sessions/${encodeURIComponent(session.id)}`,
        {
          method: "DELETE",
          credentials: "same-origin",
        },
      );

      const result = await readResponse(response);

      if (!response.ok) {
        throw new Error(result.error || "Unable to revoke this session.");
      }

      if (result.currentSessionRevoked) {
        setSignedOut(true);
        setProfile(null);
        setSessions([]);
        setNotice({
          kind: "success",
          text: "This session was revoked. Sign in again to continue.",
        });
        return;
      }

      setSessions((current) => current.filter((item) => item.id !== session.id));
      setNotice({
        kind: "success",
        text: "The selected session has been revoked.",
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to revoke this session.",
      });
    } finally {
      setRevokingId(null);
    }
  }

  async function handleRevokeOthers() {
    if (sessions.filter((session) => !session.isCurrent).length === 0) return;

    if (!window.confirm("Sign out all other devices? Your current session will remain active.")) {
      return;
    }

    setNotice(null);
    setRevokingOthers(true);

    try {
      const response = await fetch("/api/v1/auth/sessions/revoke-others", {
        method: "POST",
        credentials: "same-origin",
      });

      const result = await readResponse(response);

      if (!response.ok) {
        throw new Error(result.error || "Unable to revoke other sessions.");
      }

      await loadAccount();

      setNotice({
        kind: "success",
        text: `${result.revokedCount ?? 0} other session(s) have been revoked.`,
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to revoke other sessions.",
      });
    } finally {
      setRevokingOthers(false);
    }
  }

  async function handleDeleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);

    if (deleteConfirmation !== "DELETE") {
      setNotice({
        kind: "error",
        text: 'Type DELETE exactly to confirm account deletion.',
      });
      return;
    }

    if (!deletePassword) {
      setNotice({
        kind: "error",
        text: "Enter your password to confirm account deletion.",
      });
      return;
    }

    setDeleting(true);

    try {
      const response = await fetch("/api/v1/auth/me", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: deletePassword,
          confirmation: "DELETE",
        }),
      });

      const result = await readResponse(response);

      if (!response.ok) {
        throw new Error(
          result.code === "SOLE_ORGANIZATION_OWNER"
            ? "Transfer ownership of your organization before deleting this account."
            : result.error || "Unable to delete your account.",
        );
      }

      setDeleted(true);
      setSignedOut(true);
      setProfile(null);
      setSessions([]);
      setDeletePassword("");
      setDeleteConfirmation("");
      setNotice({
        kind: "success",
        text: "Your account has been deleted and your sessions have been revoked.",
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to delete your account.",
      });
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#09090f] px-5 text-white">
        <div className="flex items-center gap-3 text-sm text-zinc-400">
          <LoaderCircle className="size-5 animate-spin text-violet-400" />
          Loading your account...
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#09090f] text-white">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-6">
          <div>
            <a
              href="/"
              className="inline-flex items-center gap-2 text-sm text-zinc-400 transition hover:text-white"
            >
              <ArrowLeft className="size-4" />
              Knock
            </a>
            <h1 className="mt-4 text-3xl font-bold tracking-tight">
              Account settings
            </h1>
            <p className="mt-2 text-sm text-zinc-400">
              Manage your personal information and account security.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadAccount()}
            disabled={loading || signedOut || deleted}
            className={secondaryButton}
          >
            <RefreshCw className="size-4" />
            Refresh
          </button>
        </header>

        {notice && (
          <div
            role={notice.kind === "error" ? "alert" : "status"}
            className={`mb-6 flex items-start gap-3 rounded-xl border p-4 text-sm ${
              notice.kind === "error"
                ? "border-red-500/25 bg-red-500/[0.07] text-red-200"
                : "border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-200"
            }`}
          >
            {notice.kind === "error" ? (
              <XCircle className="mt-0.5 size-5 shrink-0" />
            ) : (
              <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
            )}
            <p>{notice.text}</p>
          </div>
        )}

        {signedOut || deleted || !profile ? (
          <section className="rounded-2xl border border-white/10 bg-white/3 p-8 text-center">
            <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-300">
              {deleted ? <Check className="size-7" /> : <LogOut className="size-7" />}
            </div>
            <h2 className="mt-5 text-xl font-semibold">
              {deleted ? "Account deleted" : "Customer session required"}
            </h2>
            <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-zinc-400">
              {deleted
                ? "Your account and active sessions have been deleted."
                : "Sign in through the application that uses Knock, then return to this account page."}
            </p>
          </section>
        ) : (
          <div className="space-y-8">
            <section id="profile" className="scroll-mt-6">
              <SectionHeading
                eyebrow="PERSONAL INFORMATION"
                title="Profile"
                description="Update the information associated with your customer account."
              />

              <div className="rounded-2xl border border-white/10 bg-white/3 p-5 sm:p-7">
                <div className="mb-7 flex flex-wrap items-center gap-4">
                  <div className="flex size-16 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-violet-500/15 text-xl font-semibold text-violet-200">
                    {profile.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={profile.imageUrl}
                        alt="Profile"
                        className="size-full object-cover"
                      />
                    ) : (
                      getInitials(profile)
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {[profile.firstName, profile.lastName].filter(Boolean).join(" ") ||
                        profile.username ||
                        profile.email ||
                        "Your account"}
                    </p>
                    <p className="mt-1 break-all text-sm text-zinc-400">
                      {profile.email || "No email address"}
                    </p>
                    <div className="mt-2 inline-flex items-center gap-1.5 text-xs">
                      {profile.emailVerifiedAt ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-300">
                          <ShieldCheck className="size-3.5" />
                          Email verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-amber-300">
                          <AlertTriangle className="size-3.5" />
                          Email not verified
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <form onSubmit={handleProfileSave} className="space-y-5">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-zinc-300">
                      First name
                      <input
                        className={inputClass}
                        value={firstName}
                        onChange={(event) => setFirstName(event.target.value)}
                        maxLength={100}
                        autoComplete="given-name"
                        disabled={saving}
                        placeholder="First name"
                      />
                    </label>

                    <label className="block text-sm font-medium text-zinc-300">
                      Last name
                      <input
                        className={inputClass}
                        value={lastName}
                        onChange={(event) => setLastName(event.target.value)}
                        maxLength={100}
                        autoComplete="family-name"
                        disabled={saving}
                        placeholder="Last name"
                      />
                    </label>
                  </div>

                  <label className="block text-sm font-medium text-zinc-300">
                    Username
                    <input
                      className={inputClass}
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                      minLength={3}
                      maxLength={30}
                      autoComplete="username"
                      disabled={saving}
                      placeholder="your_username"
                    />
                    <span className="mt-1.5 block text-xs font-normal text-zinc-500">
                      3â€“30 characters. Letters, numbers, underscores, and hyphens.
                    </span>
                  </label>

                  <label className="block text-sm font-medium text-zinc-300">
                    Profile image URL
                    <input
                      className={inputClass}
                      type="url"
                      inputMode="url"
                      value={imageUrl}
                      onChange={(event) => setImageUrl(event.target.value)}
                      maxLength={2048}
                      disabled={saving}
                      placeholder="https://example.com/avatar.png"
                    />
                    <span className="mt-1.5 block text-xs font-normal text-zinc-500">
                      Use a publicly accessible HTTPS image URL.
                    </span>
                  </label>

                  <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                    <p className="text-sm font-medium text-zinc-300">Email address</p>
                    <p className="mt-1 break-all text-sm text-zinc-400">
                      {profile.email || "No email address"}
                    </p>
                    <p className="mt-2 text-xs text-zinc-500">
                      Email changes require a separate verification flow and are not available here yet.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
                    <p className="text-xs text-zinc-500">
                      Member since {formatDate(profile.createdAt)}
                    </p>
                    <button
                      type="submit"
                      className={primaryButton}
                      disabled={saving}
                    >
                      {saving && <LoaderCircle className="size-4 animate-spin" />}
                      {saving ? "Saving..." : "Save changes"}
                    </button>
                  </div>
                </form>
              </div>
            </section>

            <PasskeySettings />
            <MfaSettings />

            <SocialAccountsSettings />

            <OrganizationSettings />

            <section id="sessions" className="scroll-mt-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <SectionHeading
                  eyebrow="ACCOUNT SECURITY"
                  title="Active sessions"
                  description="Review the devices currently signed in to your account."
                />
                <span className="mb-5 rounded-full border border-white/10 bg-white/4 px-3 py-1 text-xs text-zinc-300">
                  {activeSessionCount} active
                </span>
              </div>

              <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/3">
                {sessions.length === 0 ? (
                  <div className="p-8 text-center text-sm text-zinc-400">
                    No active sessions were returned.
                  </div>
                ) : (
                  <div className="divide-y divide-white/10">
                    {sessions.map((session) => (
                      <article
                        key={session.id}
                        className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
                      >
                        <div className="flex min-w-0 items-start gap-4">
                          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/4 text-zinc-300">
                            <DeviceIcon userAgent={session.userAgent} />
                          </div>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-medium text-white">
                                {getDeviceLabel(session.userAgent)}
                              </h3>
                              {session.isCurrent && (
                                <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                  This device
                                </span>
                              )}
                            </div>

                            <p className="mt-1 text-xs text-zinc-400">
                              IP address: {session.ipAddress || "Not recorded"}
                            </p>

                            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500">
                              <span className="inline-flex items-center gap-1.5">
                                <Clock3 className="size-3.5" />
                                Last active: {formatDate(session.lastActiveAt)}
                              </span>
                              <span>
                                Created: {formatDate(session.createdAt)}
                              </span>
                              <span>
                                Expires: {formatDate(session.expiresAt)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          className={session.isCurrent ? secondaryButton : dangerButton}
                          onClick={() => void handleRevokeSession(session)}
                          disabled={revokingId === session.id}
                        >
                          {revokingId === session.id ? (
                            <LoaderCircle className="size-4 animate-spin" />
                          ) : (
                            <LogOut className="size-4" />
                          )}
                          {session.isCurrent ? "Sign out here" : "Revoke"}
                        </button>
                      </article>
                    ))}
                  </div>
                )}

                <div className="flex flex-col gap-3 border-t border-white/10 bg-black/10 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-zinc-200">
                      Sign out other devices
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Your current device will stay signed in.
                    </p>
                  </div>
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => void handleRevokeOthers()}
                    disabled={
                      revokingOthers ||
                      sessions.filter((session) => !session.isCurrent).length === 0
                    }
                  >
                    {revokingOthers ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="size-4" />
                    )}
                    Revoke other sessions
                  </button>
                </div>
              </div>

              {currentSession && (
                <p className="mt-3 text-xs text-zinc-500">
                  This browser's session expires {formatDate(currentSession.expiresAt)}.
                </p>
              )}
            </section>

            <section id="danger-zone" className="scroll-mt-6">
              <SectionHeading
                eyebrow="IRREVERSIBLE ACTIONS"
                title="Delete account"
                description="Permanently remove your customer account and revoke its sessions."
              />

              <div className="rounded-2xl border border-red-500/25 bg-red-500/[0.035] p-5 sm:p-7">
                <div className="flex items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-red-500/10 text-red-300">
                    <Trash2 className="size-5" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-red-200">
                      Permanently delete your account
                    </h3>
                    <p className="mt-1 text-sm leading-6 text-zinc-400">
                      This removes your customer profile, credentials, linked identities,
                      organization memberships, and active sessions. This action cannot be undone.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleDeleteAccount} className="mt-6 space-y-4">
                  <label className="block text-sm font-medium text-zinc-300">
                    Current password
                    <input
                      className={inputClass}
                      type="password"
                      value={deletePassword}
                      onChange={(event) => setDeletePassword(event.target.value)}
                      autoComplete="current-password"
                      maxLength={1024}
                      required
                      disabled={deleting}
                      placeholder="Enter your current password"
                    />
                  </label>

                  <label className="block text-sm font-medium text-zinc-300">
                    Type DELETE to confirm
                    <input
                      className={inputClass}
                      value={deleteConfirmation}
                      onChange={(event) => setDeleteConfirmation(event.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                      required
                      disabled={deleting}
                      placeholder="DELETE"
                    />
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-red-500/15 pt-5">
                    <p className="max-w-lg text-xs leading-5 text-zinc-500">
                      If you are the only owner of an organization, transfer ownership before deleting your account.
                    </p>
                    <button
                      type="submit"
                      className={dangerButton}
                      disabled={
                        deleting ||
                        !deletePassword ||
                        deleteConfirmation !== "DELETE"
                      }
                    >
                      {deleting ? (
                        <LoaderCircle className="size-4 animate-spin" />
                      ) : (
                        <Trash2 className="size-4" />
                      )}
                      {deleting ? "Deleting..." : "Delete account"}
                    </button>
                  </div>
                </form>
              </div>
            </section>
          </div>
        )}

        <footer className="mt-12 border-t border-white/10 pt-6 text-center text-xs text-zinc-600">
          Knock account security
        </footer>
      </div>
    </main>
  );
}
