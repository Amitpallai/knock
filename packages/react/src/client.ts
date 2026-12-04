export type KnockScope = "profile:read" | "email:read";

export interface KnockUser {
  id: string;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  imageUrl: string | null;
  email?: string;
  emailVerified?: boolean;
}

export interface KnockSession {
  userId: string | null;
  expiresAt: number;
  scopes: KnockScope[];
}

export interface KnockClientOptions {
  baseUrl: string;
  environmentId: string;
  redirectUri: string;
  scopes?: readonly KnockScope[];
  tokenStorage?: "memory" | "sessionStorage";
  fetchTimeoutMs?: number;
}

interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
}

interface OAuthTransaction {
  state: string;
  verifier: string;
  createdAt: number;
}

interface ClientSnapshot {
  isLoaded: boolean;
  isSignedIn: boolean;
  user: KnockUser | null;
  session: KnockSession | null;
  error: Error | null;
}

const OAUTH_TRANSACTION_KEY = "knock.oauth.transaction";
const TOKEN_STORAGE_KEY = "knock.react.tokens";
const AFTER_SIGN_IN_KEY = "knock.after-sign-in";
const KNOWN_SCOPES: KnockScope[] = ["profile:read", "email:read"];

function randomBase64Url(bytes: number): string {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);

  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function encodeBase64Url(value: ArrayBuffer): string {
  const bytes = new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function createChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );

  return encodeBase64Url(digest);
}

function isTokenResponse(value: unknown): value is TokenResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;

  const token = value as Record<string, unknown>;

  return (
    typeof token.access_token === "string" &&
    token.access_token.length > 0 &&
    token.access_token.length <= 16_384 &&
    token.token_type === "Bearer" &&
    typeof token.expires_in === "number" &&
    Number.isInteger(token.expires_in) &&
    token.expires_in > 0 &&
    token.expires_in <= 300 &&
    typeof token.refresh_token === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(token.refresh_token) &&
    typeof token.refresh_expires_in === "number" &&
    Number.isInteger(token.refresh_expires_in) &&
    token.refresh_expires_in > 0 &&
    token.refresh_expires_in <= 7_776_000
  );
}

export class KnockError extends Error {
  constructor(
    message: string,
    public readonly code = "Knock_ERROR",
    public readonly status?: number,
  ) {
    super(message);
    this.name = "KnockError";
  }
}

export class KnockClient {
  private readonly baseUrl: string;
  private readonly environmentId: string;
  private readonly redirectUri: string;
  private readonly scopes: KnockScope[];
  private readonly tokenStorage: "memory" | "sessionStorage";
  private readonly fetchTimeoutMs: number;

  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private accessTokenExpiresAt = 0;
  private refreshTokenExpiresAt = 0;
  private refreshPromise: Promise<string | null> | null = null;
  private initializationPromise: Promise<void> | null = null;
  private redirectingAfterSignIn = false;

  private snapshot: ClientSnapshot = {
    isLoaded: false,
    isSignedIn: false,
    user: null,
    session: null,
    error: null,
  };

  private listeners = new Set<() => void>();

  constructor(options: KnockClientOptions) {
    let base: URL;
    let redirect: URL;

    try {
      base = new URL(options.baseUrl);
      redirect = new URL(options.redirectUri);
    } catch {
      throw new KnockError("Invalid Knock URL configuration.", "INVALID_CONFIG");
    }

    const localHosts = ["localhost", "127.0.0.1", "[::1]"];

    if (
      base.username ||
      base.password ||
      base.pathname !== "/" ||
      base.search ||
      base.hash ||
      !(
        base.protocol === "https:" ||
        (base.protocol === "http:" && localHosts.includes(base.hostname))
      )
    ) {
      throw new KnockError(
        "The Knock base URL must be an HTTPS origin or localhost without a path.",
        "INVALID_CONFIG",
      );
    }

    if (
      redirect.username ||
      redirect.password ||
      redirect.hash ||
      !(
        redirect.protocol === "https:" ||
        (redirect.protocol === "http:" && localHosts.includes(redirect.hostname))
      )
    ) {
      throw new KnockError("The redirect URI must use HTTPS or localhost.", "INVALID_CONFIG");
    }

    if (!options.environmentId?.trim() || options.environmentId.length > 200) {
      throw new KnockError("A valid environment ID is required.", "INVALID_CONFIG");
    }

    const fetchTimeoutMs = options.fetchTimeoutMs ?? 10_000;

    if (
      !Number.isInteger(fetchTimeoutMs) ||
      fetchTimeoutMs < 250 ||
      fetchTimeoutMs > 120_000
    ) {
      throw new KnockError(
        "fetchTimeoutMs must be an integer between 250 and 120000.",
        "INVALID_CONFIG",
      );
    }

    if (
      options.tokenStorage !== undefined &&
      options.tokenStorage !== "memory" &&
      options.tokenStorage !== "sessionStorage"
    ) {
      throw new KnockError(
        "tokenStorage must be memory or sessionStorage.",
        "INVALID_CONFIG",
      );
    }

    const scopes = [...(options.scopes ?? [])];

    if (
      new Set(scopes).size !== scopes.length ||
      scopes.some((scope) => !KNOWN_SCOPES.includes(scope))
    ) {
      throw new KnockError("One or more OAuth scopes are invalid.", "INVALID_SCOPE");
    }

    this.baseUrl = base.origin;
    this.environmentId = options.environmentId.trim();
    this.redirectUri = redirect.toString();
    this.scopes = KNOWN_SCOPES.filter((scope) => scopes.includes(scope));
    this.tokenStorage = options.tokenStorage ?? "memory";
    this.fetchTimeoutMs = fetchTimeoutMs;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  private publish(next: Partial<ClientSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next };

    for (const listener of this.listeners) {
      listener();
    }
  }

  private persistTokens() {
    if (this.tokenStorage !== "sessionStorage") return;

    try {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify({
        accessToken: this.accessToken,
        refreshToken: this.refreshToken,
        accessTokenExpiresAt: this.accessTokenExpiresAt,
        refreshTokenExpiresAt: this.refreshTokenExpiresAt,
      }));
    } catch {
      this.publish({
        error: new KnockError("Unable to persist the session in sessionStorage."),
      });
    }
  }

  private clearTokens() {
    this.accessToken = null;
    this.refreshToken = null;
    this.accessTokenExpiresAt = 0;
    this.refreshTokenExpiresAt = 0;

    try {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Storage may be unavailable in restricted browser contexts.
    }
  }

  private async request(
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    const controller = new AbortController();
    const timeout = window.setTimeout(
      () => controller.abort(),
      this.fetchTimeoutMs,
    );

    try {
      return await fetch(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        credentials: "omit",
        cache: "no-store",
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new KnockError("The Knock request timed out.", "TIMEOUT");
      }

      throw new KnockError("Unable to connect to Knock.", "NETWORK_ERROR");
    } finally {
      window.clearTimeout(timeout);
    }
  }

  private async exchange(
    parameters: Record<string, string>,
  ): Promise<TokenResponse> {
    const query = new URLSearchParams({ client_id: this.environmentId });

    const response = await this.request(
      `/api/v1/oauth/token?${query.toString()}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams(parameters).toString(),
      },
    );

    const body: unknown = await response.json().catch(() => null);

    if (!response.ok || !isTokenResponse(body)) {
      const data = body as Record<string, unknown> | null;

      throw new KnockError(
        typeof data?.error_description === "string"
          ? data.error_description
          : "Knock could not complete the token request.",
        typeof data?.error === "string" ? data.error : "TOKEN_ERROR",
        response.status,
      );
    }

    return body;
  }

  private saveTokenResponse(tokens: TokenResponse) {
    const now = Date.now();

    this.accessToken = tokens.access_token;
    this.refreshToken = tokens.refresh_token;
    this.accessTokenExpiresAt = now + tokens.expires_in * 1000;
    this.refreshTokenExpiresAt = now + tokens.refresh_expires_in * 1000;

    this.persistTokens();
  }

  private async fetchUser(): Promise<KnockUser | null> {
    if (!this.accessToken || !this.scopes.includes("profile:read")) {
      return null;
    }

    const response = await this.request(
      `/api/v1/public/environments/${encodeURIComponent(this.environmentId)}/user`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          Accept: "application/json",
        },
      },
    );

    if (response.status === 401) {
      this.clearTokens();
      throw new KnockError("Your Knock session has expired.", "SESSION_EXPIRED", 401);
    }

    if (!response.ok) {
      throw new KnockError("Unable to load the authenticated user.", "USER_FETCH_FAILED", response.status);
    }

    const body = await response.json() as { user?: KnockUser };

    if (!body.user || typeof body.user.id !== "string") {
      throw new KnockError("Knock returned an invalid user profile.", "INVALID_USER");
    }

    return body.user;
  }

  private async updateAuthenticatedSnapshot() {
    if (!this.accessToken) {
      this.publish({
        isLoaded: true,
        isSignedIn: false,
        user: null,
        session: null,
      });
      return;
    }

    const user = await this.fetchUser();

    this.publish({
      isLoaded: true,
      isSignedIn: true,
      user,
      session: {
        userId: user?.id ?? null,
        expiresAt: this.accessTokenExpiresAt,
        scopes: [...this.scopes],
      },
      error: null,
    });
  }

  initialize(): Promise<void> {
    if (!this.initializationPromise) {
      this.initializationPromise = this.performInitialize();
    }

    return this.initializationPromise;
  }

  private async performInitialize(): Promise<void> {
    let callbackError: Error | null = null;

    try {
      await this.handleOAuthCallback();
    } catch (error) {
      callbackError =
        error instanceof Error
          ? error
          : new Error("Authentication callback processing failed.");
    }

    if (this.redirectingAfterSignIn) return;

    try {
      let hasPendingRedirect = false;

      try {
        hasPendingRedirect = sessionStorage.getItem(AFTER_SIGN_IN_KEY) !== null;
      } catch {
        hasPendingRedirect = false;
      }

      if (!this.accessToken && (this.tokenStorage === "sessionStorage" || hasPendingRedirect)) {
        try {
          const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);

          if (raw) {
            const stored = JSON.parse(raw) as {
              accessToken?: string;
              refreshToken?: string;
              accessTokenExpiresAt?: number;
              refreshTokenExpiresAt?: number;
            };

            if (
              typeof stored.refreshToken === "string" &&
              typeof stored.refreshTokenExpiresAt === "number" &&
              stored.refreshTokenExpiresAt > Date.now()
            ) {
              this.refreshToken = stored.refreshToken;
              this.refreshTokenExpiresAt = stored.refreshTokenExpiresAt;
            }

            if (
              typeof stored.accessToken === "string" &&
              typeof stored.accessTokenExpiresAt === "number" &&
              stored.accessTokenExpiresAt > Date.now()
            ) {
              this.accessToken = stored.accessToken;
              this.accessTokenExpiresAt = stored.accessTokenExpiresAt;
            }
          }
        } catch {
          this.clearTokens();
        }
      }

      if ((!this.accessToken || this.accessTokenExpiresAt - Date.now() < 30_000) && this.refreshToken) {
        await this.refresh();
      }

      await this.updateAuthenticatedSnapshot();

      if (callbackError) {
        this.publish({ error: callbackError });
      }

      if (hasPendingRedirect) {
        try {
          sessionStorage.removeItem(AFTER_SIGN_IN_KEY);

          if (this.tokenStorage === "memory") {
            sessionStorage.removeItem(TOKEN_STORAGE_KEY);
          }
        } catch {
          // Storage may be unavailable in restricted browser contexts.
        }
      }
    } catch (error) {
      this.publish({
        isLoaded: true,
        error: error instanceof Error ? error : new Error("Authentication initialization failed."),
      });
    }
  }

  private async handleOAuthCallback(): Promise<void> {
    const url = new URL(window.location.href);
    const codeValues = url.searchParams.getAll("code");
    const stateValues = url.searchParams.getAll("state");
    const errorValues = url.searchParams.getAll("error");

    const code = codeValues[0] ?? null;
    const returnedState = stateValues[0] ?? null;
    const oauthError = errorValues[0] ?? null;

    if (codeValues.length === 0 && errorValues.length === 0) return;

    const cleanUrl = `${url.pathname}${url.hash}`;
    window.history.replaceState({}, document.title, cleanUrl);

    if (
      codeValues.length > 1 ||
      stateValues.length > 1 ||
      errorValues.length > 1
    ) {
      throw new KnockError(
        "The OAuth callback contains duplicate parameters.",
        "INVALID_CALLBACK",
      );
    }

    let transaction: OAuthTransaction | null = null;

    try {
      const raw = sessionStorage.getItem(OAUTH_TRANSACTION_KEY);
      if (raw) transaction = JSON.parse(raw) as OAuthTransaction;
    } catch {
      transaction = null;
    }

    if (
      !transaction ||
      !returnedState ||
      returnedState !== transaction.state ||
      Date.now() - transaction.createdAt < 0 ||
      Date.now() - transaction.createdAt > 10 * 60 * 1000
    ) {
      throw new KnockError("OAuth state validation failed. Please sign in again.", "INVALID_STATE");
    }

    sessionStorage.removeItem(OAUTH_TRANSACTION_KEY);

    if (oauthError) {
      try {
        sessionStorage.removeItem(AFTER_SIGN_IN_KEY);
      } catch {
        // Storage may be unavailable.
      }

      throw new KnockError(
        "Authorization was denied or cancelled.",
        oauthError,
      );
    }

    if (!code) {
      throw new KnockError("The OAuth callback did not contain an authorization code.", "MISSING_CODE");
    }

    const tokens = await this.exchange({
      grant_type: "authorization_code",
      client_id: this.environmentId,
      code,
      redirect_uri: this.redirectUri,
      code_verifier: transaction.verifier,
    });

    this.saveTokenResponse(tokens);

    let redirectValue: string | null = null;

    try {
      redirectValue = sessionStorage.getItem(AFTER_SIGN_IN_KEY);
    } catch {
      redirectValue = null;
    }

    if (redirectValue) {
      try {
        const target = new URL(redirectValue, window.location.origin);

        if (
          target.origin === window.location.origin &&
          (target.protocol === "http:" || target.protocol === "https:")
        ) {
          sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify({
            accessToken: this.accessToken,
            refreshToken: this.refreshToken,
            accessTokenExpiresAt: this.accessTokenExpiresAt,
            refreshTokenExpiresAt: this.refreshTokenExpiresAt,
          }));

          this.redirectingAfterSignIn = true;
          window.location.assign(target.href);
          return;
        }

        sessionStorage.removeItem(AFTER_SIGN_IN_KEY);
      } catch {
        try {
          sessionStorage.removeItem(AFTER_SIGN_IN_KEY);
        } catch {
          // Storage may be unavailable.
        }
      }
    }
  }

  async signIn(): Promise<void> {
    await this.startOAuth("sign-in");
  }

  async signUp(): Promise<void> {
    await this.startOAuth("sign-up");
  }

  private async startOAuth(screen: "sign-in" | "sign-up"): Promise<void> {
    const state = randomBase64Url(32);
    const verifier = randomBase64Url(32);
    const challenge = await createChallenge(verifier);

    const transaction: OAuthTransaction = {
      state,
      verifier,
      createdAt: Date.now(),
    };

    sessionStorage.setItem(
      OAUTH_TRANSACTION_KEY,
      JSON.stringify(transaction),
    );

    const query = new URLSearchParams({
      response_type: "code",
      client_id: this.environmentId,
      redirect_uri: this.redirectUri,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });

    if (this.scopes.length > 0) {
      query.set("scope", this.scopes.join(" "));
    }

    window.location.assign(
      `${this.baseUrl}/oauth/${screen}?${query.toString()}`,
    );
  }

  async refresh(): Promise<string | null> {
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = this.performRefresh();

    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async performRefresh(): Promise<string | null> {
    if (!this.refreshToken || this.refreshTokenExpiresAt <= Date.now()) {
      this.clearTokens();
      this.publish({
        isSignedIn: false,
        user: null,
        session: null,
      });
      return null;
    }

    try {
      const tokens = await this.exchange({
        grant_type: "refresh_token",
        client_id: this.environmentId,
        refresh_token: this.refreshToken,
      });

      this.saveTokenResponse(tokens);
      await this.updateAuthenticatedSnapshot();

      return this.accessToken;
    } catch (error) {
      const authError = error instanceof KnockError ? error : null;

      if (
        authError?.code === "invalid_grant" ||
        authError?.status === 400
      ) {
        this.clearTokens();
        this.publish({
          isSignedIn: false,
          user: null,
          session: null,
          error: authError,
        });
      } else {
        this.publish({
          error:
            error instanceof Error
              ? error
              : new Error("Knock could not refresh the session."),
        });
      }

      throw error;
    }
  }

  async getAccessToken(options?: { refresh?: boolean }): Promise<string | null> {
    const shouldRefresh =
      options?.refresh === true ||
      !this.accessToken ||
      this.accessTokenExpiresAt - Date.now() < 30_000;

    if (shouldRefresh) {
      return this.refresh();
    }

    return this.accessToken;
  }

  async signOut(): Promise<void> {
    const token = this.refreshToken;

    try {
      if (token) {
        const query = new URLSearchParams({ client_id: this.environmentId });

        const response = await this.request(
          `/api/v1/oauth/revoke?${query.toString()}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              client_id: this.environmentId,
              token,
              token_type_hint: "refresh_token",
            }).toString(),
          },
        );

        if (!response.ok) {
          throw new KnockError(
            "Knock could not revoke the current session.",
            "REVOCATION_FAILED",
            response.status,
          );
        }
      }
    } finally {
      this.clearTokens();

      try {
        sessionStorage.removeItem(OAUTH_TRANSACTION_KEY);
        sessionStorage.removeItem(AFTER_SIGN_IN_KEY);
      } catch {
        // Storage may be unavailable in restricted browser contexts.
      }

      this.publish({
        isLoaded: true,
        isSignedIn: false,
        user: null,
        session: null,
        error: null,
      });
    }
  }
}