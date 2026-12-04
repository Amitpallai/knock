import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type RemoteJWKSetOptions,
} from "jose";

const ACCESS_TOKEN_TTL_SECONDS = 5 * 60;
const CLOCK_TOLERANCE_SECONDS = 5;

export interface KnockAccessTokenClaims extends JWTPayload {
  iss: string;
  aud: string;
  sub: string;
  sid: string;
  iat: number;
  exp: number;
  scope: string;
}

export interface KnockSessionVerifierOptions {
  baseUrl: string;
  environmentId: string;
  timeoutDuration?: number;
  cooldownDuration?: number;
  cacheMaxAge?: number;
}

export class KnockConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KnockConfigurationError";
  }
}

function normalizeBaseUrl(value: string): URL {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 2048
  ) {
    throw new KnockConfigurationError(
      "A valid Knock base URL is required.",
    );
  }

  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new KnockConfigurationError(
      "The Knock base URL is invalid.",
    );
  }

  const localHost =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1";

  if (
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && localHost)) ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.pathname !== "/" ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new KnockConfigurationError(
      "Knock must use HTTPS, except for localhost development.",
    );
  }

  return url;
}

function normalizeEnvironmentId(value: string): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 200
  ) {
    throw new KnockConfigurationError(
      "A valid Knock environment ID is required.",
    );
  }

  return value.trim();
}

const ALLOWED_SCOPES = ["profile:read", "email:read"] as const;

function isValidScopeClaim(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value === "") return true;

  const parts = value.split(" ");
  if (parts.some((part) => !ALLOWED_SCOPES.includes(
    part as (typeof ALLOWED_SCOPES)[number]
  ))) return false;

  if (new Set(parts).size !== parts.length) return false;

  return ALLOWED_SCOPES
    .filter((scope) => parts.includes(scope))
    .join(" ") === value;
}

function isValidClaims(
  payload: JWTPayload,
  environmentId: string,
): payload is KnockAccessTokenClaims {
  const issuer = `knock:${environmentId}`;

  if (
    payload.iss !== issuer ||
    payload.aud !== issuer ||
    typeof payload.sub !== "string" ||
    payload.sub.length === 0 ||
    typeof payload.sid !== "string" ||
    payload.sid.length === 0 ||
    !isValidScopeClaim(payload.scope) ||
    !Number.isSafeInteger(payload.iat) ||
    !Number.isSafeInteger(payload.exp)
  ) {
    return false;
  }

  const now = Math.floor(Date.now() / 1000);
  const issuedAt = payload.iat as number;
  const expiresAt = payload.exp as number;

  return (
    issuedAt <= now + CLOCK_TOLERANCE_SECONDS &&
    expiresAt > now - CLOCK_TOLERANCE_SECONDS &&
    expiresAt > issuedAt &&
    expiresAt - issuedAt <= ACCESS_TOKEN_TTL_SECONDS
  );
}

export function createKnockSessionVerifier(
  options: KnockSessionVerifierOptions,
) {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const environmentId = normalizeEnvironmentId(
    options.environmentId,
  );

  const issuer = `knock:${environmentId}`;

  const jwksUrl = new URL(
    `/api/v1/public/environments/${encodeURIComponent(environmentId)}/jwks`,
    baseUrl,
  );

  const jwksOptions: RemoteJWKSetOptions = {
    timeoutDuration: options.timeoutDuration ?? 5000,
    cooldownDuration: options.cooldownDuration ?? 30_000,
    cacheMaxAge: options.cacheMaxAge ?? 600_000,
  };

  const jwks = createRemoteJWKSet(jwksUrl, jwksOptions);

  async function verifyAccessToken(
    token: string,
  ): Promise<KnockAccessTokenClaims | null> {
    if (
      typeof token !== "string" ||
      token.length === 0 ||
      token.length > 16_384
    ) {
      return null;
    }

    try {
      const { payload, protectedHeader } = await jwtVerify(
        token,
        jwks,
        {
          algorithms: ["RS256"],
          issuer,
          audience: issuer,
          requiredClaims: [
            "iss",
            "aud",
            "sub",
            "sid",
            "iat",
            "exp",
          ],
          clockTolerance: CLOCK_TOLERANCE_SECONDS,
        },
      );

      if (
        protectedHeader.typ !== "JWT" ||
        typeof protectedHeader.kid !== "string" ||
        protectedHeader.kid.length === 0 ||
        !isValidClaims(payload, environmentId)
      ) {
        return null;
      }

      return payload;
    } catch {
      return null;
    }
  }

  return {
    verifyAccessToken,
    jwksUrl: jwksUrl.toString(),
  };
}