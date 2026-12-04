"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";

export interface KnockComponentLabels {
  signInTitle: string;
  signUpTitle: string;
  signInDescription: string;
  signUpDescription: string;
  continueToSignIn: string;
  continueToSignUp: string;
  newToKnock: string;
  alreadyHaveAccount: string;
  createAccount: string;
  signIn: string;
  activeOrganization: string;
  personalAccount: string;
  organizations: string;
  noOrganizations: string;
  organizationProfile: string;
  member: string;
  members: string;
  scanMfaQr: string;
  openAuthenticator: string;
  multiFactorAuth: string;
  session: string;
  revokeOtherSessions: string;
  organizationName: string;
  organizationSlug: string;
  createOrganization: string;
  creating: string;
  verificationCode: string;
  enableMfa: string;
  disableMfa: string;
  passkeys: string;
  addPasskey: string;
  remove: string;
  sessions: string;
  currentSession: string;
  revoke: string;
  resendVerification: string;
  verificationSent: string;
  verified: string;
  notVerified: string;
  email: string;
  requestPasswordReset: string;
  newPassword: string;
  confirmPassword: string;
  resetPassword: string;
  passwordMismatch: string;
  resetRequested: string;
  resetComplete: string;
  accessDenied: string;
  error: string;
}

export const defaultKnockLabels: KnockComponentLabels = {
  signInTitle: "Sign in",
  signUpTitle: "Create your account",
  signInDescription: "Continue securely with Knock.",
  signUpDescription: "Create an account securely with Knock.",
  continueToSignIn: "Continue to sign in",
  continueToSignUp: "Continue to create account",
  newToKnock: "New to Knock?",
  alreadyHaveAccount: "Already have an account?",
  createAccount: "Create account",
  signIn: "Sign in",
  activeOrganization: "Active organization",
  personalAccount: "Personal account",
  organizations: "Organizations",
  noOrganizations: "You are not a member of any organizations.",
  organizationProfile: "organization profile",
  member: "member",
  members: "members",
  scanMfaQr: "Scan this QR code with your authenticator app",
  openAuthenticator: "Open authenticator setup",
  multiFactorAuth: "Multi-factor authentication",
  session: "Session",
  revokeOtherSessions: "Revoke other sessions",
  organizationName: "Organization name",
  organizationSlug: "Organization URL",
  createOrganization: "Create organization",
  creating: "Creating…",
  verificationCode: "Authenticator code",
  enableMfa: "Enable MFA",
  disableMfa: "Disable MFA",
  passkeys: "Passkeys",
  addPasskey: "Add passkey",
  remove: "Remove",
  sessions: "Sessions",
  currentSession: "Current session",
  revoke: "Revoke",
  resendVerification: "Resend verification email",
  verificationSent: "Verification email sent.",
  verified: "Email verified",
  notVerified: "Email not verified",
  email: "Email address",
  requestPasswordReset: "Send password reset link",
  newPassword: "New password",
  confirmPassword: "Confirm password",
  resetPassword: "Reset password",
  passwordMismatch: "Passwords do not match.",
  resetRequested: "If the account exists, a reset link has been sent.",
  resetComplete: "Your password has been updated.",
  accessDenied: "You do not have permission to view this content.",
  error: "The request could not be completed.",
};

function labelsWith(
  labels?: Partial<KnockComponentLabels>,
): KnockComponentLabels {
  return { ...defaultKnockLabels, ...labels };
}

function classes(base: string, custom?: string): string {
  return [base, custom].filter(Boolean).join(" ");
}

function ErrorMessage({ children }: { children: string }) {
  return <p className="knock-error" role="alert">{children}</p>;
}

export function Protect({
  children,
  role,
  roles,
  permission,
  permissions,
  userPermissions,
  fallback = null,
  labels,
}: {
  children: ReactNode;
  role?: string | null;
  roles?: readonly string[];
  permission?: string;
  permissions?: readonly string[];
  userPermissions?: readonly string[];
  fallback?: ReactNode;
  labels?: Partial<KnockComponentLabels>;
}) {
  const allowed =
    (!roles || (role !== undefined && role !== null && roles.includes(role))) &&
    (!permissions ||
      permissions.every((item) => userPermissions?.includes(item))) &&
    (!permission || Boolean(userPermissions?.includes(permission)));

  if (allowed) return <>{children}</>;
  return <>{fallback ?? <p role="status">{labelsWith(labels).accessDenied}</p>}</>;
}

export function CreateOrganization({
  onCreate,
  className,
  labels,
}: {
  onCreate: (input: { name: string; slug: string }) => void | Promise<void>;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const id = useId();
  const text = labelsWith(labels);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onCreate({ name: name.trim(), slug: slug.trim() });
      setName("");
      setSlug("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={classes("knock-account__form", className)}
      aria-label={text.createOrganization}
      onSubmit={(event) => void submit(event)}
    >
      <label htmlFor={`${id}-name`}>{text.organizationName}</label>
      <input
        id={`${id}-name`}
        required
        minLength={2}
        maxLength={100}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <label htmlFor={`${id}-slug`}>{text.organizationSlug}</label>
      <input
        id={`${id}-slug`}
        required
        minLength={2}
        maxLength={50}
        pattern="[A-Za-z0-9][A-Za-z0-9_-]*"
        value={slug}
        onChange={(event) => setSlug(event.target.value)}
      />
      <button type="submit" disabled={busy}>
        {busy ? text.creating : text.createOrganization}
      </button>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
    </form>
  );
}

export interface KnockPasskey {
  id: string;
  name: string;
  createdAt?: string;
  lastUsedAt?: string | null;
}

export function PasskeyManager({
  passkeys,
  onAdd,
  onRemove,
  className,
  labels,
}: {
  passkeys: KnockPasskey[];
  onAdd: () => void | Promise<void>;
  onRemove: (passkeyId: string) => void | Promise<void>;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const text = labelsWith(labels);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  async function run(key: string, action: () => void | Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text.error);
    } finally {
      setBusy("");
    }
  }

  return (
    <section
      className={classes("knock-account", className)}
      aria-label={text.passkeys}
    >
      <h2>{text.passkeys}</h2>
      <button
        type="button"
        disabled={Boolean(busy)}
        onClick={() => void run("add", onAdd)}
      >
        {text.addPasskey}
      </button>
      <ul className="knock-account__list">
        {passkeys.map((passkey) => (
          <li key={passkey.id}>
            <span>{passkey.name}</span>
            {passkey.lastUsedAt ? (
              <time dateTime={passkey.lastUsedAt}>{passkey.lastUsedAt}</time>
            ) : null}
            <button
              type="button"
              disabled={Boolean(busy)}
              aria-label={`${text.remove} ${passkey.name}`}
              onClick={() =>
                void run(passkey.id, () => onRemove(passkey.id))
              }
            >
              {text.remove}
            </button>
          </li>
        ))}
      </ul>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
    </section>
  );
}

export interface KnockSessionItem {
  id: string;
  createdAt: string;
  expiresAt: string;
  device?: string | null;
  ipAddress?: string | null;
  current?: boolean;
}

export function SessionManager({
  sessions,
  onRevoke,
  onRevokeOthers,
  className,
  labels,
}: {
  sessions: KnockSessionItem[];
  onRevoke: (sessionId: string) => void | Promise<void>;
  onRevokeOthers?: () => void | Promise<void>;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const text = labelsWith(labels);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  async function run(key: string, action: () => void | Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text.error);
    } finally {
      setBusy("");
    }
  }

  return (
    <section
      className={classes("knock-account", className)}
      aria-label={text.sessions}
    >
      <h2>{text.sessions}</h2>
      {onRevokeOthers ? (
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void run("others", onRevokeOthers)}
        >
          {text.revokeOtherSessions}
        </button>
      ) : null}
      <ul className="knock-account__list">
        {sessions.map((session) => (
          <li key={session.id}>
            <div>
              <strong>{session.device || text.session}</strong>
              {session.current ? <span> · {text.currentSession}</span> : null}
              {session.ipAddress ? <span> · {session.ipAddress}</span> : null}
              <p>
                <time dateTime={session.createdAt}>{session.createdAt}</time>
                {" — "}
                <time dateTime={session.expiresAt}>{session.expiresAt}</time>
              </p>
            </div>
            {!session.current ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() =>
                  void run(session.id, () => onRevoke(session.id))
                }
              >
                {text.revoke}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
    </section>
  );
}

export function MFASetup({
  enabled = false,
  setupUri,
  qrCode,
  onEnable,
  onDisable,
  className,
  labels,
}: {
  enabled?: boolean;
  setupUri?: string;
  qrCode?: string;
  onEnable: (code: string) => void | Promise<void>;
  onDisable?: (code: string) => void | Promise<void>;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const id = useId();
  const text = labelsWith(labels);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const safeQrCode =
    qrCode &&
    (/^https:\/\//i.test(qrCode) || /^data:image\/png;base64,/i.test(qrCode))
      ? qrCode
      : undefined;
  const safeSetupUri = setupUri?.startsWith("otpauth://") ? setupUri : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (enabled && onDisable) await onDisable(code);
      else await onEnable(code);
      setCode("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={classes("knock-account__form", className)}
      aria-label={text.multiFactorAuth}
      onSubmit={(event) => void submit(event)}
    >
      {!enabled && safeQrCode ? (
        <img src={safeQrCode} alt={text.scanMfaQr} />
      ) : null}
      {!enabled && safeSetupUri ? (
        <a href={safeSetupUri}>{text.openAuthenticator}</a>
      ) : null}
      <label htmlFor={id}>{text.verificationCode}</label>
      <input
        id={id}
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern="[0-9]{6}"
        minLength={6}
        maxLength={6}
        required
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      <button type="submit" disabled={busy || (enabled && !onDisable)}>
        {enabled ? text.disableMfa : text.enableMfa}
      </button>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
    </form>
  );
}

export function EmailVerification({
  email,
  verified = false,
  onResend,
  className,
  labels,
}: {
  email?: string | null;
  verified?: boolean;
  onResend: () => void | Promise<void>;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const text = labelsWith(labels);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function resend() {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await onResend();
      setNotice(text.verificationSent);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={classes("knock-account", className)}
      aria-label={text.email}
    >
      <p>{email}</p>
      <p role="status">{verified ? text.verified : text.notVerified}</p>
      {!verified ? (
        <button type="button" disabled={busy} onClick={() => void resend()}>
          {text.resendVerification}
        </button>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
    </section>
  );
}

export function PasswordReset({
  token,
  onRequestReset,
  onReset,
  className,
  labels,
}: {
  token?: string;
  onRequestReset?: (email: string) => void | Promise<void>;
  onReset?: (input: { token: string; newPassword: string }) => void | Promise<void>;
  className?: string;
  labels?: Partial<KnockComponentLabels>;
}) {
  const id = useId();
  const text = labelsWith(labels);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    if (token && password !== confirmation) {
      setError(text.passwordMismatch);
      return;
    }
    setBusy(true);
    try {
      if (token) {
        if (!onReset) throw new Error(text.error);
        await onReset({ token, newPassword: password });
      } else {
        if (!onRequestReset) throw new Error(text.error);
        await onRequestReset(email.trim());
      }
      setNotice(token ? text.resetComplete : text.resetRequested);
      setPassword("");
      setConfirmation("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : text.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className={classes("knock-account__form", className)}
      aria-label={token ? text.resetPassword : text.requestPasswordReset}
      onSubmit={(event) => void submit(event)}
    >
      {token ? (
        <>
          <label htmlFor={`${id}-password`}>{text.newPassword}</label>
          <input
            id={`${id}-password`}
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={1024}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <label htmlFor={`${id}-confirm`}>{text.confirmPassword}</label>
          <input
            id={`${id}-confirm`}
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={1024}
            required
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </>
      ) : (
        <>
          <label htmlFor={`${id}-email`}>{text.email}</label>
          <input
            id={`${id}-email`}
            type="email"
            autoComplete="email"
            maxLength={320}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </>
      )}
      <button type="submit" disabled={busy}>
        {token ? text.resetPassword : text.requestPasswordReset}
      </button>
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
    </form>
  );
}
