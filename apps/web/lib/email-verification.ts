export function isEmailVerificationRequired(
  email: string | null | undefined,
  emailVerifiedAt: Date | string | null | undefined,
): boolean {
  if (emailVerifiedAt) {
    return false;
  }

  if (
    process.env.NODE_ENV !== "development" ||
    process.env.Knock_DEV_SKIP_EMAIL_VERIFICATION !== "true"
  ) {
    return true;
  }

  const allowedEmail =
    process.env.Knock_DEV_SKIP_EMAIL_VERIFICATION_EMAIL
      ?.trim()
      .toLowerCase();

  if (!allowedEmail || !email) {
    return true;
  }

  return email.trim().toLowerCase() !== allowedEmail;
}
