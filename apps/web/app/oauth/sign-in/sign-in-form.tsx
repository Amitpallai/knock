"use client";

import { useState, type FormEvent } from "react";
import { startAuthentication } from "@simplewebauthn/browser";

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
  socialMfa: boolean;
  passwordlessMfa: boolean;
  socialError: string;
  ssoError: string;
};

export default function OAuthSignInForm({
  params,
  applicationName,
  socialMfa,
  passwordlessMfa,
  socialError,
  ssoError,
}: Props) {
  const oauthReturnTo = `/oauth/sign-in?${new URLSearchParams(params).toString()}`;
  const forgotPasswordUrl = `/oauth/forgot-password?${new URLSearchParams({
    returnTo: oauthReturnTo,
  }).toString()}`;

  const [identifier, setIdentifier] = useState("");
  const [passwordlessEmail, setPasswordlessEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [challengeToken, setChallengeToken] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [mfaStep, setMfaStep] = useState(socialMfa || passwordlessMfa);
  const [socialMfaStep, setSocialMfaStep] = useState(socialMfa);
  const [authMode, setAuthMode] = useState<
    "password" | "magic_link" | "email_otp"
  >("password");
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [passwordlessMessage, setPasswordlessMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const socialErrorMessages: Record<string, string> = {
    account_link_required:
      "An account already uses this email. Sign in with that account, then link this provider from Account settings.",
    account_unavailable: "This account is unavailable.",
    identity_conflict:
      "This social account is already linked to another account.",
    google_access_denied: "Google sign-in was cancelled.",
    github_access_denied: "GitHub sign-in was cancelled.",
    invalid_or_expired_social_state:
      "This sign-in attempt expired. Please try again.",
    social_rate_limited: "Too many attempts. Please wait and try again.",
    social_mfa_required: "Verify your second factor to finish signing in.",
    social_sign_in_failed:
      "Google sign-in could not be completed. Please try again.",
    github_sign_in_failed:
      "GitHub sign-in could not be completed. Please try again.",
    social_identity_invalid:
      "The provider did not return an eligible verified account.",
    invalid_google_response: "Google returned an invalid response.",
    invalid_github_response: "GitHub returned an invalid response.",
    invalid_social_state: "This sign-in attempt is invalid. Please try again.",
    social_sign_in_unavailable: "Social sign-in is temporarily unavailable.",
    sso_required:
      "Your organization requires sign-in through its SSO provider.",
    sso_access_denied: "Your account is not authorized for this organization.",
    sso_email_domain_mismatch:
      "The organization returned an email outside its verified domain.",
    sso_configuration_changed:
      "The organization SSO configuration changed. Try again.",
    sso_sign_in_failed:
      "Organization SSO could not be completed. Please try again.",
    sso_unavailable: "Organization SSO is temporarily unavailable.",
    invalid_or_expired_sso_state:
      "This SSO sign-in attempt expired. Please try again.",
    invalid_sso_state: "This SSO sign-in attempt is invalid. Please try again.",
    invalid_sso_response: "The identity provider returned an invalid response.",
    sso_identity_invalid:
      "The identity provider did not return a valid identity.",
  };
  const [error, setError] = useState(
    socialErrorMessages[socialError] ?? socialErrorMessages[ssoError] ?? "",
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch("/api/v1/oauth/sign-in", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          identifier,
          password,
          ...params,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to sign in.");
        return;
      }

      if (result.mfaRequired === true) {
        if (typeof result.challengeToken !== "string") {
          setError("The MFA challenge response was invalid.");
          return;
        }

        setChallengeToken(result.challengeToken);
        setVerificationCode("");
        setMfaStep(true);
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

  async function handleOrganizationSso() {
    setError("");

    if (!identifier.trim()) {
      setError("Enter your work email address to continue with SSO.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/v1/oauth/sso/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: identifier.trim(), ...params }),
      });
      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Organization SSO is unavailable.");
        return;
      }

      if (typeof result.redirectTo !== "string") {
        setError("The organization SSO response was invalid.");
        return;
      }

      window.location.assign(result.redirectTo);
    } catch {
      setError("Unable to connect to organization SSO. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleMfaSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch(
        socialMfaStep
          ? "/api/v1/oauth/social/mfa/verify"
          : "/api/v1/oauth/mfa/verify",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            socialMfaStep
              ? { code: verificationCode.trim() }
              : {
                  ...(challengeToken ? { challengeToken } : {}),
                  code: verificationCode.trim(),
                },
          ),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to verify your code.");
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

  async function handlePasskeySignIn() {
    setError("");
    setLoading(true);

    try {
      const optionsResponse = await fetch("/api/v1/oauth/passkeys/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const optionsResult = await optionsResponse.json();

      if (!optionsResponse.ok) {
        setError(optionsResult.error || "Unable to start passkey sign-in.");
        return;
      }

      const assertion = await startAuthentication({
        optionsJSON: optionsResult.options,
      });
      const verifyResponse = await fetch("/api/v1/oauth/passkeys/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: optionsResult.requestId,
          response: assertion,
        }),
      });
      const result = await verifyResponse.json();

      if (!verifyResponse.ok) {
        setError(result.error || "Passkey sign-in failed.");
        return;
      }

      if (typeof result.redirectTo !== "string") {
        setError("The authorization response was invalid.");
        return;
      }

      window.location.assign(result.redirectTo);
    } catch (error) {
      setError(
        error instanceof Error && error.name === "NotAllowedError"
          ? "Passkey sign-in was cancelled."
          : "Unable to complete passkey sign-in.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function requestPasswordlessSignIn() {
    setError("");
    setPasswordlessMessage("");
    setLoading(true);

    try {
      const response = await fetch("/api/v1/oauth/passwordless/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: passwordlessEmail,
          method: authMode,
          ...params,
        }),
      });
      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "Unable to send sign-in instructions.");
        return;
      }

      setPasswordlessMessage(
        result.message ||
          "If an account exists for that email, sign-in instructions will be sent.",
      );
      if (authMode === "email_otp") {
        setEmailOtpSent(true);
      }
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function verifyEmailOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch("/api/v1/oauth/passwordless/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: "email_otp",
          email: passwordlessEmail,
          token: verificationCode.trim(),
          ...params,
        }),
      });
      const result = await response.json();

      if (!response.ok) {
        setError(result.error || "The sign-in code is invalid or expired.");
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

  function returnToPasswordSignIn() {
    setMfaStep(false);
    setSocialMfaStep(false);
    setChallengeToken("");
    setVerificationCode("");
    setPassword("");
    setError("");
    setAuthMode("password");
    setEmailOtpSent(false);
    setPasswordlessMessage("");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12 text-foreground">
      <div className="w-full max-w-md">
        <div className="mb-9 text-center">
          <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-2xl bg-violet-600 text-white text-xl font-bold shadow-lg shadow-violet-950/40">
            A
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Knock</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Secure sign-in for your applications
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-7 shadow-2xl shadow-black/30 sm:p-9">
          {mfaStep ? (
            <>
              <div className="mb-6 flex size-12 items-center justify-center rounded-xl bg-violet-500/15 text-violet-700 dark:text-violet-300">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  className="size-6"
                  aria-hidden="true"
                >
                  <rect x="5" y="10" width="14" height="11" rx="2" />
                  <path d="M8 10V7a4 4 0 1 1 8 0v3" />
                  <path d="M12 14v3" />
                </svg>
              </div>

              <h2 className="text-xl font-semibold">Two-factor verification</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Enter the six-digit code from your authenticator app, or use one
                of your recovery codes.
              </p>

              <form onSubmit={handleMfaSubmit} className="mt-8 space-y-5">
                <div>
                  <label
                    htmlFor="oauth-mfa-code"
                    className="mb-2 block text-sm font-medium"
                  >
                    Authentication or recovery code
                  </label>
                  <input
                    id="oauth-mfa-code"
                    type="text"
                    inputMode="text"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                    maxLength={128}
                    value={verificationCode}
                    onChange={(event) =>
                      setVerificationCode(event.target.value)
                    }
                    placeholder="Enter your code"
                    className="h-12 w-full rounded-xl border border-border bg-background px-4 text-center text-lg tracking-widest outline-none transition placeholder:text-sm placeholder:tracking-normal placeholder:text-muted-foreground focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                  />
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
                  disabled={loading || !verificationCode.trim()}
                  className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 text-white font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? "Verifying..." : "Verify and continue"}
                </button>

                <button
                  type="button"
                  onClick={returnToPasswordSignIn}
                  disabled={loading}
                  className="w-full text-sm font-medium text-muted-foreground transition hover:text-foreground disabled:opacity-50"
                >
                  Back to sign in
                </button>
              </form>
            </>
          ) : (
            <>
              <h2 className="text-xl font-semibold">Welcome back</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Sign in to continue to{" "}
                <span className="font-medium text-foreground">
                  {applicationName}
                </span>
                .
              </p>

              <a
                href={`/api/v1/oauth/social/google?${new URLSearchParams(params).toString()}`}
                className="flex h-12 w-full items-center justify-center rounded-xl border border-border bg-muted/50 font-medium transition hover:bg-muted"
              >
                Continue with Google
              </a>

              <a
                href={`/api/v1/oauth/social/github?${new URLSearchParams(params).toString()}`}
                className="mt-3 flex h-12 w-full items-center justify-center rounded-xl border border-border bg-muted/50 font-medium transition hover:bg-muted"
              >
                Continue with GitHub
              </a>

              <button
                type="button"
                onClick={() => void handlePasskeySignIn()}
                disabled={loading}
                className="mt-3 flex h-12 w-full items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/10 font-medium text-violet-700 dark:text-violet-100 transition hover:bg-violet-500/20 disabled:opacity-60"
              >
                {loading ? "Waiting for passkey..." : "Continue with a passkey"}
              </button>

              <div className="my-6 flex items-center gap-4 text-xs text-muted-foreground">
                <div className="h-px flex-1 bg-muted" />
                OR CONTINUE WITH EMAIL
                <div className="h-px flex-1 bg-muted" />
              </div>

              <div className="mb-5 grid grid-cols-3 gap-2">
                {(
                  [
                    ["password", "Password"],
                    ["magic_link", "Sign-in link"],
                    ["email_otp", "Email code"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setAuthMode(mode);
                      setEmailOtpSent(false);
                      setPasswordlessMessage("");
                      setError("");
                    }}
                    className={`rounded-lg px-2 py-2 text-xs font-medium transition ${
                      authMode === mode
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {authMode === "password" ? (
                <form onSubmit={handleSubmit} className="space-y-5">
                  <div>
                    <label
                      htmlFor="oauth-identifier"
                      className="mb-2 block text-sm font-medium"
                    >
                      Email or username
                    </label>
                    <input
                      id="oauth-identifier"
                      type="text"
                      autoComplete="username"
                      required
                      maxLength={320}
                      value={identifier}
                      onChange={(event) => setIdentifier(event.target.value)}
                      placeholder="you@example.com or username"
                      className="h-12 w-full rounded-xl border border-border bg-background px-4 text-sm outline-none transition placeholder:text-muted-foreground focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="oauth-password"
                      className="mb-2 block text-sm font-medium"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="oauth-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        required
                        maxLength={1024}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="Enter your password"
                        className="h-12 w-full rounded-xl border border-border bg-background px-4 pr-20 text-sm outline-none transition placeholder:text-muted-foreground focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? "Hide" : "Show"}
                      </button>
                    </div>
                  </div>

                  <div className="flex justify-end -mt-2">
                    <a
                      href={forgotPasswordUrl}
                      className="text-sm font-medium text-violet-700 dark:text-violet-300 hover:text-violet-700 dark:text-violet-300"
                    >
                      Forgot password?
                    </a>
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
                    className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 text-white font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {loading ? "Signing in..." : "Continue"}
                  </button>
                </form>
              ) : (
                <form
                  onSubmit={(event) => {
                    if (authMode === "email_otp" && emailOtpSent) {
                      void verifyEmailOtp(event);
                    } else {
                      event.preventDefault();
                      void requestPasswordlessSignIn();
                    }
                  }}
                  className="space-y-5"
                >
                  <div>
                    <label
                      htmlFor="passwordless-email"
                      className="mb-2 block text-sm font-medium"
                    >
                      Email address
                    </label>
                    <input
                      id="passwordless-email"
                      type="email"
                      autoComplete="email"
                      required
                      maxLength={320}
                      value={passwordlessEmail}
                      onChange={(event) => setPasswordlessEmail(event.target.value)}
                      placeholder="you@example.com"
                      className="h-12 w-full rounded-xl border border-border bg-background px-4 text-sm outline-none transition placeholder:text-muted-foreground focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                    />
                  </div>

                  {authMode === "email_otp" && emailOtpSent && (
                    <div>
                      <label
                        htmlFor="email-otp"
                        className="mb-2 block text-sm font-medium"
                      >
                        Six-digit sign-in code
                      </label>
                      <input
                        id="email-otp"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        required
                        maxLength={6}
                        value={verificationCode}
                        onChange={(event) =>
                          setVerificationCode(
                            event.target.value.replace(/\D/g, "").slice(0, 6),
                          )
                        }
                        placeholder="000000"
                        className="h-12 w-full rounded-xl border border-border bg-background px-4 text-center text-lg tracking-[0.35em] outline-none transition placeholder:text-muted-foreground focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
                      />
                    </div>
                  )}

                  {passwordlessMessage && (
                    <p
                      role="status"
                      className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-200"
                    >
                      {passwordlessMessage}
                    </p>
                  )}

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
                    disabled={
                      loading ||
                      !passwordlessEmail.trim() ||
                      (authMode === "email_otp" &&
                        emailOtpSent &&
                        verificationCode.length !== 6)
                    }
                    className="flex h-12 w-full items-center justify-center rounded-xl bg-violet-600 text-white font-semibold transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {loading
                      ? "Please wait..."
                      : authMode === "email_otp" && emailOtpSent
                        ? "Verify and continue"
                        : authMode === "email_otp"
                          ? "Email me a code"
                          : "Email me a sign-in link"}
                  </button>

                  {authMode === "email_otp" && emailOtpSent && (
                    <button
                      type="button"
                      onClick={() => void requestPasswordlessSignIn()}
                      disabled={loading}
                      className="w-full text-sm text-muted-foreground transition hover:text-foreground disabled:opacity-50"
                    >
                      Send a new code
                    </button>
                  )}
                </form>
              )}

              <button
                type="button"
                onClick={() => void handleOrganizationSso()}
                disabled={loading || !identifier.trim()}
                className="mt-4 flex h-12 w-full items-center justify-center rounded-xl border border-border bg-muted/50 font-medium transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? "Connecting..." : "Continue with organization SSO"}
              </button>

              <p className="mt-6 text-center text-sm text-muted-foreground">
                New to this application?{" "}
                <a
                  href={`/oauth/sign-up?${new URLSearchParams(params).toString()}`}
                  className="font-medium text-violet-700 dark:text-violet-300 hover:text-violet-700 dark:text-violet-300"
                >
                  Create an account
                </a>
              </p>
            </>
          )}

          <p className="mt-7 text-center text-xs text-muted-foreground">
            Your credentials are securely handled by Knock.
          </p>
        </div>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Knock Â· Customer authentication
        </p>
      </div>
    </main>
  );
}
