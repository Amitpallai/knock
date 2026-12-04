import { Resend } from "resend";

let resendClient: Resend | null = null;

function getResend(): Resend {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    throw new Error("Email delivery is not configured.");
  }

  resendClient ??= new Resend(apiKey);
  return resendClient;
}

function getEmailFrom(): string {
  const value = process.env.EMAIL_FROM?.trim();

  if (!value || value.length > 320) {
    throw new Error("EMAIL_FROM is not configured.");
  }

  return value;
}

function getAppUrl(): string {
  const value = process.env.NEXT_PUBLIC_APP_URL?.trim();

  if (!value || value.length > 2048) {
    throw new Error("NEXT_PUBLIC_APP_URL is not configured.");
  }

  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new Error("NEXT_PUBLIC_APP_URL is invalid.");
  }

  const localHost =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]";

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (process.env.NODE_ENV === "production" &&
      (url.protocol !== "https:" || localHost)) ||
    (url.protocol === "http:" && !localHost)
  ) {
    throw new Error("NEXT_PUBLIC_APP_URL must be a valid application origin.");
  }

  return url.origin;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return entities[character] ?? character;
  });
}

async function sendEmail(input: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const result = await getResend().emails.send({
    from: getEmailFrom(),
    to: input.to,
    subject: input.subject,
    text: input.text,
    html: input.html,
  });

  if (result.error) {
    throw new Error("Email delivery failed.");
  }
}

export async function sendVerificationEmail(input: {
  to: string;
  token: string;
}): Promise<void> {
  const link = new URL("/oauth/verify-email", getAppUrl());
  link.searchParams.set("token", input.token);

  const safeLink = escapeHtml(link.toString());

  await sendEmail({
    to: input.to,
    subject: "Verify your Knock email",
    text:
      `Verify your email address by opening this link:\n${link.toString()}\n\n` +
      "This link expires in 24 hours. If you did not create this account, you can ignore this email.",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#18181b">
        <h1>Verify your email</h1>
        <p>Confirm your email address to finish setting up your account.</p>
        <p><a href="${safeLink}" style="display:inline-block;padding:12px 20px;background:#6d5dfc;color:#fff;text-decoration:none;border-radius:8px">Verify email</a></p>
        <p>This link expires in 24 hours.</p>
        <p style="color:#71717a;font-size:13px">If you did not create this account, you can ignore this email.</p>
      </div>
    `,
  });
}

export async function sendPasswordResetEmail(input: {
  to: string;
  token: string;
  returnTo?: string;
}): Promise<void> {
  const link = new URL("/oauth/reset-password", getAppUrl());
  link.searchParams.set("token", input.token);

  if (input.returnTo) {
    link.searchParams.set("returnTo", input.returnTo);
  }

  const safeLink = escapeHtml(link.toString());

  await sendEmail({
    to: input.to,
    subject: "Reset your Knock password",
    text:
      `Reset your password by opening this link:\n${link.toString()}\n\n` +
      "This link expires in one hour. If you did not request a reset, you can ignore this email.",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#18181b">
        <h1>Reset your password</h1>
        <p>We received a request to reset your Knock password.</p>
        <p><a href="${safeLink}" style="display:inline-block;padding:12px 20px;background:#6d5dfc;color:#fff;text-decoration:none;border-radius:8px">Reset password</a></p>
        <p>This link expires in one hour. Resetting your password signs out your active sessions.</p>
        <p style="color:#71717a;font-size:13px">If you did not request a reset, you can ignore this email.</p>
      </div>
    `,
  });
}

export async function sendMagicLinkEmail(input: {
  to: string;
  token: string;
}): Promise<void> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.token)) {
    throw new Error("A valid magic link token is required.");
  }

  const link = new URL("/oauth/magic-link", getAppUrl());
  link.searchParams.set("token", input.token);
  const safeLink = escapeHtml(link.toString());

  await sendEmail({
    to: input.to,
    subject: "Your Knock sign-in link",
    text:
      `Sign in to Knock by opening this link:\n${link.toString()}\n\n` +
      "This link expires in 15 minutes and can only be used once. If you did not request it, you can ignore this email.",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#18181b">
        <h1>Your sign-in link</h1>
        <p>Use this link to securely sign in to your account.</p>
        <p><a href="${safeLink}" style="display:inline-block;padding:12px 20px;background:#6d5dfc;color:#fff;text-decoration:none;border-radius:8px">Continue to Knock</a></p>
        <p>This link expires in 15 minutes and can only be used once.</p>
        <p style="color:#71717a;font-size:13px">If you did not request it, you can ignore this email.</p>
      </div>
    `,
  });
}

export async function sendEmailOtp(input: {
  to: string;
  code: string;
}): Promise<void> {
  if (!/^\d{6}$/.test(input.code)) {
    throw new Error("A valid email verification code is required.");
  }

  await sendEmail({
    to: input.to,
    subject: "Your Knock sign-in code",
    text:
      `Your Knock sign-in code is ${input.code}.\n\n` +
      "This code expires in 15 minutes and can only be used once. If you did not request it, you can ignore this email.",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#18181b">
        <h1>Your sign-in code</h1>
        <p>Enter this code to securely sign in to your account:</p>
        <p style="font-size:28px;font-weight:bold;letter-spacing:8px">${input.code}</p>
        <p>This code expires in 15 minutes and can only be used once.</p>
        <p style="color:#71717a;font-size:13px">If you did not request it, you can ignore this email.</p>
      </div>
    `,
  });
}

export async function sendLoginNotificationEmail(input: {
  to: string;
  ipAddress?: string;
  userAgent?: string;
  riskScore: number;
  suspicious: boolean;
}): Promise<void> {
  const location = input.ipAddress || "an unknown IP address";
  const device = input.userAgent?.slice(0, 160) || "an unknown device";
  const subject = input.suspicious
    ? "Suspicious Knock sign-in detected"
    : "New Knock sign-in";

  await sendEmail({
    to: input.to,
    subject,
    text:
      `${subject}.\n\nIP address: ${location}\nDevice: ${device}\nRisk score: ${input.riskScore}/100\n\n` +
      "If this was not you, reset your password and revoke active sessions immediately.",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#18181b">
        <h1>${escapeHtml(subject)}</h1>
        <p>A sign-in was detected for your Knock account.</p>
        <p><strong>IP address:</strong> ${escapeHtml(location)}<br><strong>Device:</strong> ${escapeHtml(device)}<br><strong>Risk score:</strong> ${input.riskScore}/100</p>
        <p>If this was not you, reset your password and revoke active sessions immediately.</p>
      </div>
    `,
  });
}

export async function sendPlatformVerificationEmail(input: {
  to: string;
  token: string;
}): Promise<void> {
  const link = new URL("/verify-email", getAppUrl());
  link.searchParams.set("token", input.token);

  const safeLink = escapeHtml(link.toString());

  await sendEmail({
    to: input.to,
    subject: "Verify your Knock platform email",
    text:
      `Verify your Knock platform email by opening this link:\n${link.toString()}\n\n` +
      "This link expires in 24 hours. If you did not create this account, you can ignore this email.",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#18181b">
        <h1>Verify your platform email</h1>
        <p>Confirm your email address to secure your Knock platform account.</p>
        <p><a href="${safeLink}" style="display:inline-block;padding:12px 20px;background:#6d5dfc;color:#fff;text-decoration:none;border-radius:8px">Verify email</a></p>
        <p>This link expires in 24 hours.</p>
        <p style="color:#71717a;font-size:13px">If you did not create this account, you can ignore this email.</p>
      </div>
    `,
  });
}

export async function sendOrganizationInvitationEmail(input: {
  to: string;
  token: string;
  organizationName: string;
  inviterName?: string;
  role: "ADMIN" | "MEMBER";
}): Promise<void> {
  if (
    typeof input.token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.token)
  ) {
    throw new Error("A valid organization invitation token is required.");
  }

  const organizationName = input.organizationName.trim();
  const inviterName = input.inviterName?.trim() || "An organization administrator";

  if (!organizationName || organizationName.length > 200) {
    throw new Error("A valid organization name is required.");
  }

  const link = new URL("/oauth/accept-organization-invitation", getAppUrl());
  link.searchParams.set("token", input.token);

  const safeLink = escapeHtml(link.toString());
  const safeOrganizationName = escapeHtml(organizationName);
  const safeInviterName = escapeHtml(inviterName);
  const roleLabel = input.role === "ADMIN" ? "administrator" : "member";

  await sendEmail({
    to: input.to,
    subject: `You're invited to join ${organizationName} on Knock`,
    text:
      `${inviterName} invited you to join ${organizationName} on Knock as an ${roleLabel}.\n\n` +
      `Accept your invitation:\n${link.toString()}\n\n` +
      "This invitation expires in seven days. If you were not expecting this invitation, you can ignore this email.",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#18181b">
        <h1>You're invited to join ${safeOrganizationName}</h1>
        <p>${safeInviterName} invited you to join <strong>${safeOrganizationName}</strong> on Knock as an ${roleLabel}.</p>
        <p><a href="${safeLink}" style="display:inline-block;padding:12px 20px;background:#6d5dfc;color:#fff;text-decoration:none;border-radius:8px">Accept invitation</a></p>
        <p>This invitation expires in seven days. You'll need to sign in with the email address that received this invitation and have that email verified.</p>
        <p style="color:#71717a;font-size:13px">If you were not expecting this invitation, you can ignore this email.</p>
      </div>
    `,
  });
}