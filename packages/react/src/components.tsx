"use client";

import type { ReactNode, ButtonHTMLAttributes } from "react";
import { useId, useState } from "react";

import type { KnockUser } from "./client";
import { useAuth } from "./provider";
import {
  defaultKnockLabels,
  type KnockComponentLabels,
} from "./account-components";

type KnockButtonAction = () => Promise<void>;

function getDisplayName(user: KnockUser): string {
  return (
    [user.firstName, user.lastName].filter(Boolean).join(" ") ||
    user.username ||
    user.email ||
    "Account"
  );
}

function getInitials(user: KnockUser): string {
  const nameParts = [user.firstName, user.lastName].filter(
    (part): part is string =>
      typeof part === "string" && part.trim().length > 0,
  );
  const parts =
    nameParts.length > 0 ? nameParts : [user.username || user.email || "User"];

  return parts
    .slice(0, 2)
    .map((part) => Array.from(part.trim())[0] ?? "")
    .join("")
    .toUpperCase();
}

function useButtonAction(onError?: (error: Error) => void) {
  const [error, setError] = useState<Error | null>(null);

  async function run(
    action: KnockButtonAction,
    redirectUrl?: string,
  ): Promise<void> {
    setError(null);

    try {
      if (redirectUrl) {
        sessionStorage.setItem("knock.after-sign-in", redirectUrl);
      }

      await action();
    } catch (caught) {
      const nextError =
        caught instanceof Error
          ? caught
          : new Error("Knock could not complete this action.");
      setError(nextError);
      onError?.(nextError);
    }
  }

  return { error, run };
}

function ButtonError({ error }: { error: Error | null }) {
  return error ? (
    <span role="alert" className="knock-error">
      {error.message}
    </span>
  ) : null;
}

export interface KnockChildrenProps {
  children: ReactNode;
}

export function SignedIn({ children }: KnockChildrenProps) {
  const { isLoaded, isSignedIn } = useAuth();

  return isLoaded && isSignedIn ? <>{children}</> : null;
}

export function SignedOut({ children }: KnockChildrenProps) {
  const { isLoaded, isSignedIn } = useAuth();

  return isLoaded && !isSignedIn ? <>{children}</> : null;
}

export interface KnockButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "onClick" | "onError"
> {
  children?: ReactNode;
  redirectUrl?: string;
  onError?: (error: Error) => void;
}

export interface KnockAuthComponentProps {
  redirectUrl?: string;
  className?: string;
  title?: ReactNode;
  description?: ReactNode;
  primaryActionLabel?: ReactNode;
  switchPrompt?: ReactNode;
  switchActionLabel?: ReactNode;
  labels?: Partial<KnockComponentLabels>;
  onError?: (error: Error) => void;
}

export interface KnockUserAvatarProps {
  size?: number;
  alt?: string;
  className?: string;
}

export interface KnockUserProfileProps {
  avatarSize?: number;
  showEmail?: boolean;
  className?: string;
}

function AuthCard({
  mode,
  redirectUrl,
  className,
  title,
  description,
  primaryActionLabel,
  switchPrompt,
  switchActionLabel,
  labels,
  onError,
}: KnockAuthComponentProps & { mode: "sign-in" | "sign-up" }) {
  const headingId = useId();
  const isSignIn = mode === "sign-in";
  const text = { ...defaultKnockLabels, ...labels };
  const rootClassName = ["knock-auth", className].filter(Boolean).join(" ");

  return (
    <div className={rootClassName}>
      <section className="knock-auth__card" aria-labelledby={headingId}>
        <h1 id={headingId} className="knock-auth__title">
          {title ?? (isSignIn ? text.signInTitle : text.signUpTitle)}
        </h1>
        <p className="knock-auth__description">
          {description ??
            (isSignIn ? text.signInDescription : text.signUpDescription)}
        </p>
        {isSignIn ? (
          <SignInButton
            className="knock-auth__primary"
            redirectUrl={redirectUrl}
            onError={onError}
          >
            {primaryActionLabel ?? text.continueToSignIn}
          </SignInButton>
        ) : (
          <SignUpButton
            className="knock-auth__primary"
            redirectUrl={redirectUrl}
            onError={onError}
          >
            {primaryActionLabel ?? text.continueToSignUp}
          </SignUpButton>
        )}
        <p className="knock-auth__switch">
          {switchPrompt ??
            (isSignIn ? text.newToKnock : text.alreadyHaveAccount)}{" "}
          {isSignIn ? (
            <SignUpButton
              className="knock-auth__secondary"
              redirectUrl={redirectUrl}
              onError={onError}
            >
              {switchActionLabel ?? text.createAccount}
            </SignUpButton>
          ) : (
            <SignInButton
              className="knock-auth__secondary"
              redirectUrl={redirectUrl}
              onError={onError}
            >
              {switchActionLabel ?? text.signIn}
            </SignInButton>
          )}
        </p>
      </section>
    </div>
  );
}

export function SignIn(props: KnockAuthComponentProps) {
  return <AuthCard {...props} mode="sign-in" />;
}

export function SignUp(props: KnockAuthComponentProps) {
  return <AuthCard {...props} mode="sign-up" />;
}

export function UserAvatar({
  size = 40,
  alt,
  className,
}: KnockUserAvatarProps) {
  const { isLoaded, user } = useAuth();

  if (!isLoaded || !user) return null;

  const displayName = getDisplayName(user);
  const avatarLabel = alt === undefined ? `${displayName} avatar` : alt;
  const avatarClassName = ["knock-avatar", className]
    .filter(Boolean)
    .join(" ");

  return (
    <span
      className={avatarClassName}
      style={{ width: size, height: size }}
      role={!user.imageUrl && avatarLabel ? "img" : undefined}
      aria-label={!user.imageUrl ? avatarLabel || undefined : undefined}
      aria-hidden={!user.imageUrl && !avatarLabel ? true : undefined}
    >
      {user.imageUrl ? (
        <img
          src={user.imageUrl}
          alt={alt ?? `${displayName} profile picture`}
          width={size}
          height={size}
        />
      ) : (
        <span aria-hidden="true">{getInitials(user)}</span>
      )}
    </span>
  );
}

export function UserProfile({
  avatarSize = 48,
  showEmail = true,
  className,
}: KnockUserProfileProps) {
  const { isLoaded, user } = useAuth();

  if (!isLoaded || !user) return null;

  const displayName = getDisplayName(user);
  const profileClassName = ["knock-profile", className]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={profileClassName} aria-label="Signed-in user profile">
      <UserAvatar size={avatarSize} />
      <div className="knock-profile__details">
        <h2 className="knock-profile__name">{displayName}</h2>
        {user.username ? (
          <p className="knock-profile__username">@{user.username}</p>
        ) : null}
        {showEmail && user.email ? (
          <p className="knock-profile__email">{user.email}</p>
        ) : null}
      </div>
    </section>
  );
}

export function SignInButton({
  children = "Sign in",
  redirectUrl,
  onError,
  ...props
}: KnockButtonProps) {
  const { signIn } = useAuth();
  const { error, run } = useButtonAction(onError);

  return (
    <>
      <button
        {...props}
        type={props.type ?? "button"}
        onClick={() => void run(signIn, redirectUrl)}
      >
        {children}
      </button>
      <ButtonError error={error} />
    </>
  );
}

export function SignUpButton({
  children = "Create account",
  redirectUrl,
  onError,
  ...props
}: KnockButtonProps) {
  const { signUp } = useAuth();
  const { error, run } = useButtonAction(onError);

  return (
    <>
      <button
        {...props}
        type={props.type ?? "button"}
        onClick={() => void run(signUp, redirectUrl)}
      >
        {children}
      </button>
      <ButtonError error={error} />
    </>
  );
}

export function SignOutButton({
  children = "Sign out",
  onError,
  ...props
}: Omit<KnockButtonProps, "redirectUrl">) {
  const { signOut } = useAuth();
  const { error, run } = useButtonAction(onError);

  return (
    <>
      <button
        {...props}
        type={props.type ?? "button"}
        onClick={() => void run(signOut)}
      >
        {children}
      </button>
      <ButtonError error={error} />
    </>
  );
}

export function UserButton({
  onError,
  ...props
}: Omit<KnockButtonProps, "children" | "redirectUrl">) {
  const { user, signOut } = useAuth();
  const { error, run } = useButtonAction(onError);

  if (!user) return null;

  const displayName = getDisplayName(user);

  return (
    <>
      <button
        {...props}
        type={props.type ?? "button"}
        aria-label={`Sign out ${displayName}`}
        onClick={() => void run(signOut)}
      >
        <UserAvatar size={28} alt="" />
        <span>{displayName}</span>
      </button>
      <ButtonError error={error} />
    </>
  );
}
