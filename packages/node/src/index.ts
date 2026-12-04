import {
  createKnockSessionVerifier,
  type KnockAccessTokenClaims,
} from "@knock/sessions";

export type {
  KnockAccessTokenClaims,
  KnockSessionVerifierOptions,
} from "@knock/sessions";

export interface KnockNodeOptions {
  baseUrl: string;
  environmentId: string;
  fetchTimeoutMs?: number;
}

export interface KnockNodeUser {
  id: string;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  imageUrl: string | null;
  email?: string | null;
  emailVerified?: boolean;
}

export class KnockNodeError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "KnockNodeError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isUser(value: unknown): value is KnockNodeUser {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isNullableString(value.firstName) &&
    isNullableString(value.lastName) &&
    isNullableString(value.username) &&
    isNullableString(value.imageUrl) &&
    (value.email === undefined || isNullableString(value.email)) &&
    (value.emailVerified === undefined ||
      typeof value.emailVerified === "boolean")
  );
}

export function createKnockNode(options: KnockNodeOptions) {
  const fetchTimeoutMs = options.fetchTimeoutMs ?? 10_000;
  if (
    !Number.isSafeInteger(fetchTimeoutMs) ||
    fetchTimeoutMs < 250 ||
    fetchTimeoutMs > 120_000
  ) {
    throw new KnockNodeError(
      "fetchTimeoutMs must be between 250 and 120000.",
      400,
    );
  }

  const verifier = createKnockSessionVerifier({
    baseUrl: options.baseUrl,
    environmentId: options.environmentId,
  });
  const environmentId = options.environmentId.trim();
  const userEndpoint = new URL(
    `/api/v1/public/environments/${encodeURIComponent(environmentId)}/user`,
    options.baseUrl,
  );

  async function verifyAccessToken(
    token: string,
  ): Promise<KnockAccessTokenClaims | null> {
    return verifier.verifyAccessToken(token);
  }

  async function getUser(token: string): Promise<KnockNodeUser | null> {
    const claims = await verifyAccessToken(token);
    if (!claims) return null;
    if (!claims.scope.split(" ").includes("profile:read")) {
      throw new KnockNodeError(
        "The access token does not have the profile:read scope.",
        403,
      );
    }

    let response: Response;
    try {
      response = await fetch(userEndpoint, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(fetchTimeoutMs),
      });
    } catch {
      throw new KnockNodeError(
        "Unable to reach the Knock user API.",
        503,
      );
    }

    if (!response.ok) {
      throw new KnockNodeError(
        `Knock user request failed with status ${response.status}.`,
        response.status,
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new KnockNodeError(
        "Knock returned an invalid user response.",
        502,
      );
    }

    if (!isRecord(body) || !isUser(body.user)) {
      throw new KnockNodeError(
        "Knock returned an invalid user response.",
        502,
      );
    }
    return body.user;
  }

  function hasScope(
    claims: KnockAccessTokenClaims,
    scope: "profile:read" | "email:read",
  ) {
    return claims.scope.split(" ").includes(scope);
  }

  return {
    verifyAccessToken,
    getUser,
    hasScope,
    jwksUrl: verifier.jwksUrl,
  };
}
