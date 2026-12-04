const GITHUB_AUTHORIZATION_ENDPOINT =
  "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_ENDPOINT =
  "https://github.com/login/oauth/access_token";
const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";

export interface GitHubSocialProfile {
  providerUserId: string;
  email: string;
  emailVerified: true;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
}

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function validateTransactionValue(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value);
}

function validateCallbackUrl(redirectUri: string): void {
  let callback: URL;
  let configuredBase: URL;

  try {
    callback = new URL(redirectUri);
    configuredBase = new URL(requiredEnvironmentVariable("NEXT_PUBLIC_APP_URL"));
  } catch {
    throw new Error("Invalid GitHub OAuth callback configuration.");
  }

  const isLocalhost =
    configuredBase.hostname === "localhost" ||
    configuredBase.hostname === "127.0.0.1" ||
    configuredBase.hostname === "[::1]";

  const isSecureOrigin =
    configuredBase.protocol === "https:" ||
    (process.env.NODE_ENV !== "production" &&
      configuredBase.protocol === "http:" &&
      isLocalhost);

  if (
    !isSecureOrigin ||
    callback.origin !== configuredBase.origin ||
    callback.pathname !== "/api/v1/oauth/social/github/callback" ||
    callback.search ||
    callback.hash ||
    callback.username ||
    callback.password
  ) {
    throw new Error("Invalid GitHub OAuth callback URL.");
  }
}

export function buildGitHubAuthorizationUrl(input: {
  state: string;
  codeChallenge: string;
  redirectUri: string;
}): string {
  const clientId = requiredEnvironmentVariable("GITHUB_CLIENT_ID");

  if (
    !validateTransactionValue(input.state) ||
    !validateTransactionValue(input.codeChallenge)
  ) {
    throw new Error("Invalid GitHub OAuth transaction parameters.");
  }

  validateCallbackUrl(input.redirectUri);

  const url = new URL(GITHUB_AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", "read:user user:email");
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("allow_signup", "true");

  return url.toString();
}

export async function exchangeGitHubAuthorizationCode(input: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<GitHubSocialProfile> {
  if (
    typeof input.code !== "string" ||
    input.code.length < 1 ||
    input.code.length > 4096 ||
    !validateTransactionValue(input.codeVerifier)
  ) {
    throw new Error("Invalid GitHub OAuth callback parameters.");
  }

  validateCallbackUrl(input.redirectUri);

  const clientId = requiredEnvironmentVariable("GITHUB_CLIENT_ID");
  const clientSecret = requiredEnvironmentVariable("GITHUB_CLIENT_SECRET");

  const tokenResponse = await fetch(GITHUB_TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });

  if (!tokenResponse.ok) {
    throw new Error("GitHub authorization-code exchange failed.");
  }

  const tokenPayload: unknown = await tokenResponse.json();

  if (
    !tokenPayload ||
    typeof tokenPayload !== "object" ||
    !("access_token" in tokenPayload) ||
    typeof tokenPayload.access_token !== "string" ||
    tokenPayload.access_token.length < 1 ||
    tokenPayload.access_token.length > 4096 ||
    !("token_type" in tokenPayload) ||
    typeof tokenPayload.token_type !== "string" ||
    tokenPayload.token_type.toLowerCase() !== "bearer" ||
    ("error" in tokenPayload)
  ) {
    throw new Error("GitHub did not return a valid access token.");
  }

  const accessToken = tokenPayload.access_token;

  const apiHeaders = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${accessToken}`,
    "x-github-api-version": GITHUB_API_VERSION,
  };

  const [userResponse, emailsResponse] = await Promise.all([
    fetch(`${GITHUB_API_BASE}/user`, {
      headers: apiHeaders,
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    }),
    fetch(`${GITHUB_API_BASE}/user/emails`, {
      headers: apiHeaders,
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    }),
  ]);

  if (!userResponse.ok || !emailsResponse.ok) {
    throw new Error("GitHub profile verification failed.");
  }

  const [userPayload, emailsPayload]: [unknown, unknown] =
    await Promise.all([userResponse.json(), emailsResponse.json()]);

  if (
    !userPayload ||
    typeof userPayload !== "object" ||
    !("id" in userPayload) ||
    typeof userPayload.id !== "number" ||
    !Number.isSafeInteger(userPayload.id) ||
    userPayload.id <= 0
  ) {
    throw new Error("GitHub returned an invalid user profile.");
  }

  if (!Array.isArray(emailsPayload)) {
    throw new Error("GitHub returned an invalid email list.");
  }

  const verifiedPrimaryEmail = emailsPayload.find(
    (entry: unknown) =>
      !!entry &&
      typeof entry === "object" &&
      "email" in entry &&
      typeof entry.email === "string" &&
      entry.email.length <= 320 &&
      "primary" in entry &&
      entry.primary === true &&
      "verified" in entry &&
      entry.verified === true,
  );

  if (
    !verifiedPrimaryEmail ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
      verifiedPrimaryEmail.email.trim(),
    )
  ) {
    throw new Error("GitHub account has no verified primary email.");
  }

  const fullName =
    "name" in userPayload && typeof userPayload.name === "string"
      ? userPayload.name.trim()
      : "";

  const nameParts = fullName ? fullName.split(/\s+/) : [];

  let imageUrl: string | null = null;
  if (
    "avatar_url" in userPayload &&
    typeof userPayload.avatar_url === "string"
  ) {
    try {
      const avatar = new URL(userPayload.avatar_url);
      if (avatar.protocol === "https:") {
        imageUrl = avatar.toString();
      }
    } catch {
      imageUrl = null;
    }
  }

  return {
    providerUserId: String(userPayload.id),
    email: verifiedPrimaryEmail.email.trim().toLowerCase(),
    emailVerified: true,
    firstName: nameParts[0] ?? null,
    lastName:
      nameParts.length > 1 ? nameParts.slice(1).join(" ") : null,
    imageUrl,
  };
}
