import {
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  type KeyObject,
} from "node:crypto";
import { prisma } from "database";
import { authenticateServiceAccount } from "../service-accounts/service-accounts";
import {
  normalizeOAuthScopes,
  validateOAuthScopeArray,
  type OAuthScope,
} from "../oauth/scopes";

const ACCESS_TOKEN_TTL_SECONDS = 5 * 60;
const ALGORITHM = "RS256" as const;

interface SigningKeyVerificationState {
  active: boolean;
  rotatedAt: Date | null;
  expiresAt: Date | null;
}

export type AccessTokenErrorCode =
  | "INVALID_TOKEN"
  | "SIGNING_KEY_NOT_FOUND"
  | "CONFIGURATION";

export class AccessTokenError extends Error {
  constructor(
    message: string,
    public readonly code: AccessTokenErrorCode,
  ) {
    super(message);
    this.name = "AccessTokenError";
  }
}

export interface AccessTokenClaims {
  iss: string;
  aud: string;
  sub: string;
  sid: string;
  iat: number;
  exp: number;
  scope: string;
  impersonation_id?: string;
  impersonated_by?: string;
}

function environmentIssuer(environmentId: string) {
  return `knock:${environmentId}`;
}

function getRotationGracePeriodStart(now: Date): Date {
  return new Date(now.getTime() - ACCESS_TOKEN_TTL_SECONDS * 1000);
}

function isSigningKeyValidForToken(
  signingKey: SigningKeyVerificationState,
  issuedAt: number,
  now: Date,
): boolean {
  if (signingKey.expiresAt && signingKey.expiresAt <= now) {
    return false;
  }

  if (signingKey.active) {
    return true;
  }

  if (
    !signingKey.rotatedAt ||
    signingKey.rotatedAt > now ||
    now.getTime() - signingKey.rotatedAt.getTime() >=
      ACCESS_TOKEN_TTL_SECONDS * 1000
  ) {
    return false;
  }

  // JWT iat has second precision, so same-second tokens are not trusted.
  return issuedAt < Math.floor(signingKey.rotatedAt.getTime() / 1000);
}

function base64url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

function decodeBase64url(value: string): Buffer {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  ) {
    throw new AccessTokenError("Invalid JWT encoding.", "INVALID_TOKEN");
  }

  const decoded = Buffer.from(value, "base64url");

  // Reject non-canonical Base64URL encodings, including altered padding bits.
  if (decoded.toString("base64url") !== value) {
    throw new AccessTokenError("Invalid JWT encoding.", "INVALID_TOKEN");
  }

  return decoded;
}

function getEncryptionKey(): Buffer {
  const encoded = process.env.KNOCK_SIGNING_KEY_ENCRYPTION_KEY;

  if (!encoded) {
    throw new AccessTokenError(
      "Signing-key encryption is not configured.",
      "CONFIGURATION",
    );
  }

  const key = Buffer.from(encoded, "base64");

  if (
    key.length !== 32 ||
    key.toString("base64") !== encoded
  ) {
    throw new AccessTokenError(
      "Signing-key encryption configuration is invalid.",
      "CONFIGURATION",
    );
  }

  return key;
}

function decryptPrivateKey(encrypted: string): string {
  const parts = encrypted.split(".");

  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new AccessTokenError(
      "Stored signing key has an unsupported format.",
      "CONFIGURATION",
    );
  }

  try {
    const [version, ivPart, tagPart, ciphertextPart] = parts;

    if (!version || !ivPart || !tagPart || !ciphertextPart) {
      throw new Error("Invalid encrypted key.");
    }

    const iv = decodeBase64url(ivPart);
    const tag = decodeBase64url(tagPart);
    const ciphertext = decodeBase64url(ciphertextPart);

    if (iv.length !== 12 || tag.length !== 16) {
      throw new Error("Invalid encrypted key parameters.");
    }

    const decipher = createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      iv,
    );

    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof AccessTokenError) {
      throw error;
    }

    throw new AccessTokenError(
      "Unable to decrypt the signing key.",
      "CONFIGURATION",
    );
  }
}

function parseClaims(value: unknown): AccessTokenClaims | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const claims = value as Record<string, unknown>;

  if (
    typeof claims.iss !== "string" ||
    typeof claims.aud !== "string" ||
    typeof claims.sub !== "string" ||
    typeof claims.sid !== "string" ||
    typeof claims.scope !== "string" ||
    !Number.isSafeInteger(claims.iat) ||
    !Number.isSafeInteger(claims.exp)
  ) {
    return null;
  }

  if (
    (claims.impersonation_id !== undefined &&
      (typeof claims.impersonation_id !== "string" ||
      claims.impersonation_id.length === 0 ||
      claims.impersonation_id.length > 128)) ||
    (claims.impersonated_by !== undefined &&
      (typeof claims.impersonated_by !== "string" ||
      claims.impersonated_by.length === 0 ||
      claims.impersonated_by.length > 128)) ||
    (claims.impersonation_id === undefined) !==
      (claims.impersonated_by === undefined)
  ) {
    return null;
  }

  let scopes: OAuthScope[];

  try {
    scopes = claims.scope === "" ? [] : normalizeOAuthScopes(claims.scope);
  } catch {
    return null;
  }

  if (scopes.join(" ") !== claims.scope) {
    return null;
  }

  return {
    iss: claims.iss,
    aud: claims.aud,
    sub: claims.sub,
    sid: claims.sid,
    iat: claims.iat as number,
    exp: claims.exp as number,
    scope: claims.scope,
    ...(typeof claims.impersonation_id === "string" &&
    typeof claims.impersonated_by === "string"
      ? {
          impersonation_id: claims.impersonation_id,
          impersonated_by: claims.impersonated_by,
        }
      : {}),
  };
}

export async function issueAccessToken(input: {
  environmentId: string;
  userId: string;
  sessionId: string;
  sessionExpiresAt: Date;
  scopes?: readonly OAuthScope[];
  ttlSeconds?: number;
  impersonation?: {
    id: string;
    actorPlatformUserId: string;
  };
}) {
  const ttlSeconds = input.ttlSeconds ?? ACCESS_TOKEN_TTL_SECONDS;

  if (
    !input.environmentId ||
    !input.userId ||
    !input.sessionId ||
    !(input.sessionExpiresAt instanceof Date) ||
    Number.isNaN(input.sessionExpiresAt.getTime()) ||
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds < 1 ||
    ttlSeconds > ACCESS_TOKEN_TTL_SECONDS ||
    (input.impersonation !== undefined &&
      (!input.impersonation.id ||
        input.impersonation.id.length > 128 ||
        !input.impersonation.actorPlatformUserId ||
        input.impersonation.actorPlatformUserId.length > 128))
  ) {
    throw new AccessTokenError(
      "Invalid access-token input.",
      "INVALID_TOKEN",
    );
  }

  let scopes: OAuthScope[];

  try {
    scopes = validateOAuthScopeArray(input.scopes ?? []);
  } catch {
    throw new AccessTokenError(
      "Invalid access-token scopes.",
      "INVALID_TOKEN",
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const sessionExpiry = Math.floor(
    input.sessionExpiresAt.getTime() / 1000,
  );

  const expiresAt = Math.min(
    now + ttlSeconds,
    sessionExpiry,
  );

  if (expiresAt <= now) {
    throw new AccessTokenError(
      "The session has expired.",
      "INVALID_TOKEN",
    );
  }

  const issuer = environmentIssuer(input.environmentId);
  const claims: AccessTokenClaims = {
    iss: issuer,
    aud: issuer,
    sub: input.userId,
    sid: input.sessionId,
    iat: now,
    exp: expiresAt,
    scope: scopes.join(" "),
    ...(input.impersonation
      ? {
          impersonation_id: input.impersonation.id,
          impersonated_by: input.impersonation.actorPlatformUserId,
        }
      : {}),
  };

  const signingKey = await prisma.signingKey.findFirst({
    where: {
      environmentId: input.environmentId,
      active: true,
      algorithm: ALGORITHM,
      OR: [
        { expiresAt: null },
        { expiresAt: { gt: new Date() } },
      ],
    },
    select: {
      kid: true,
      privateKeyEncrypted: true,
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  if (!signingKey) {
    throw new AccessTokenError(
      "No active signing key is available for this environment.",
      "SIGNING_KEY_NOT_FOUND",
    );
  }

  const privateKeyPem = decryptPrivateKey(
    signingKey.privateKeyEncrypted,
  );

  let privateKey: KeyObject;

  try {
    privateKey = createPrivateKey(privateKeyPem);
  } catch {
    throw new AccessTokenError(
      "Stored private signing key is invalid.",
      "CONFIGURATION",
    );
  }

  const header = {
    alg: ALGORITHM,
    typ: "JWT",
    kid: signingKey.kid,
  };

  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(claims));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();

  const signature = signer.sign(privateKey).toString("base64url");

  return {
    accessToken: `${signingInput}.${signature}`,
    tokenType: "Bearer" as const,
    expiresIn: expiresAt - now,
    expiresAt: new Date(expiresAt * 1000),
  };
}

export async function verifyAccessToken(
  token: string,
  environmentId: string,
) {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 16_384 ||
    typeof environmentId !== "string" ||
    !environmentId.trim()
  ) {
    return null;
  }

  const parts = token.split(".");

  if (parts.length !== 3) {
    return null;
  }

  try {
    const [encodedHeader, encodedPayload, encodedSignature] = parts;

    if (!encodedHeader || !encodedPayload || !encodedSignature) {
      return null;
    }

    const header = JSON.parse(
      decodeBase64url(encodedHeader).toString("utf8"),
    ) as Record<string, unknown>;

    if (
      header.alg !== ALGORITHM ||
      header.typ !== "JWT" ||
      typeof header.kid !== "string" ||
      header.kid.length === 0 ||
      header.kid.length > 200
    ) {
      return null;
    }

    const claims = parseClaims(
      JSON.parse(decodeBase64url(encodedPayload).toString("utf8")),
    );

    if (!claims) {
      return null;
    }

    const issuer = environmentIssuer(environmentId);
    const now = Math.floor(Date.now() / 1000);

    if (
      claims.iss !== issuer ||
      claims.aud !== issuer ||
      claims.exp <= now ||
      claims.iat > now + 60 ||
      claims.exp <= claims.iat ||
      claims.exp - claims.iat > ACCESS_TOKEN_TTL_SECONDS
    ) {
      return null;
    }

    const currentTime = new Date();
    const signingKey = await prisma.signingKey.findFirst({
      where: {
        environmentId,
        kid: header.kid,
        algorithm: ALGORITHM,
        OR: [
          { active: true },
          {
            active: false,
            rotatedAt: { gt: getRotationGracePeriodStart(currentTime) },
          },
        ],
      },
      select: {
        publicKey: true,
        active: true,
        rotatedAt: true,
        expiresAt: true,
      },
    });

    if (
      !signingKey ||
      !isSigningKeyValidForToken(signingKey, claims.iat, currentTime)
    ) {
      return null;
    }

    const publicKey = createPublicKey(signingKey.publicKey);
    const verifier = createVerify("RSA-SHA256");

    verifier.update(`${encodedHeader}.${encodedPayload}`);
    verifier.end();

    const validSignature = verifier.verify(
      publicKey,
      decodeBase64url(encodedSignature),
    );

    if (!validSignature) {
      return null;
    }

    // The JWT is also bound to a live database session.
    const session = await prisma.authSession.findFirst({
      where: {
        id: claims.sid,
        environmentId,
        userId: claims.sub,
        revokedAt: null,
        expiresAt: {
          gt: currentTime,
        },
        user: {
          is: {
            environmentId,
            disabledAt: null,
            deletedAt: null,
          },
        },
      },
      select: {
        id: true,
        environmentId: true,
        userId: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            firstName: true,
            lastName: true,
            imageUrl: true,
            emailVerifiedAt: true,
          },
        },
      },
    });

    if (!session) {
      return null;
    }

    return {
      claims,
      session,
    };
  } catch {
    return null;
  }
}

export interface ServiceAccountAccessTokenClaims {
  iss: string;
  aud: string;
  sub: string;
  client_id: string;
  service_account_id: string;
  token_use: "service_account";
  iat: number;
  exp: number;
  scope: string;
}

export async function issueServiceAccountAccessToken(input: {
  clientId: string;
  clientSecret: string;
}) {
  const account = await authenticateServiceAccount(input);
  const now = Math.floor(Date.now() / 1000);
  const accountExpiry = account.expiresAt
    ? Math.floor(account.expiresAt.getTime() / 1000)
    : Number.MAX_SAFE_INTEGER;
  const expiresAt = Math.min(now + ACCESS_TOKEN_TTL_SECONDS, accountExpiry);

  if (expiresAt <= now) {
    throw new AccessTokenError("Service account has expired.", "INVALID_TOKEN");
  }

  const issuer = environmentIssuer(account.environmentId);
  const claims: ServiceAccountAccessTokenClaims = {
    iss: issuer,
    aud: issuer,
    sub: account.clientId,
    client_id: account.clientId,
    service_account_id: account.serviceAccountId,
    token_use: "service_account",
    iat: now,
    exp: expiresAt,
    scope: account.scopes.join(" "),
  };

  const signingKey = await prisma.signingKey.findFirst({
    where: {
      environmentId: account.environmentId,
      active: true,
      algorithm: ALGORITHM,
      OR: [
        { expiresAt: null },
        { expiresAt: { gt: new Date() } },
      ],
    },
    select: {
      kid: true,
      privateKeyEncrypted: true,
    },
    orderBy: { createdAt: "desc" },
  });

  if (!signingKey) {
    throw new AccessTokenError(
      "No active signing key is available for this environment.",
      "SIGNING_KEY_NOT_FOUND",
    );
  }

  let privateKey: KeyObject;

  try {
    privateKey = createPrivateKey(
      decryptPrivateKey(signingKey.privateKeyEncrypted),
    );
  } catch (error) {
    if (error instanceof AccessTokenError) throw error;
    throw new AccessTokenError(
      "Stored private signing key is invalid.",
      "CONFIGURATION",
    );
  }

  const encodedHeader = base64url(JSON.stringify({
    alg: ALGORITHM,
    typ: "JWT",
    kid: signingKey.kid,
  }));
  const encodedPayload = base64url(JSON.stringify(claims));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();

  return {
    accessToken: `${signingInput}.${signer.sign(privateKey).toString("base64url")}`,
    tokenType: "Bearer" as const,
    expiresIn: expiresAt - now,
    expiresAt: new Date(expiresAt * 1000),
    scope: claims.scope,
  };
}

export async function verifyServiceAccountAccessToken(
  token: string,
  environmentId: string,
) {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 16_384 ||
    typeof environmentId !== "string" ||
    !environmentId.trim()
  ) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    if (!encodedHeader || !encodedPayload || !encodedSignature) return null;

    const header = JSON.parse(
      decodeBase64url(encodedHeader).toString("utf8"),
    ) as Record<string, unknown>;

    if (
      header.alg !== ALGORITHM ||
      header.typ !== "JWT" ||
      typeof header.kid !== "string" ||
      !header.kid ||
      header.kid.length > 200
    ) {
      return null;
    }

    const raw = JSON.parse(
      decodeBase64url(encodedPayload).toString("utf8"),
    ) as Record<string, unknown>;

    if (
      raw.token_use !== "service_account" ||
      typeof raw.iss !== "string" ||
      typeof raw.aud !== "string" ||
      typeof raw.sub !== "string" ||
      typeof raw.client_id !== "string" ||
      typeof raw.service_account_id !== "string" ||
      typeof raw.scope !== "string" ||
      !Number.isSafeInteger(raw.iat) ||
      !Number.isSafeInteger(raw.exp)
    ) {
      return null;
    }

    const scopes = raw.scope === "" ? [] : normalizeOAuthScopes(raw.scope);
    if (scopes.join(" ") !== raw.scope) return null;

    const claims = raw as unknown as ServiceAccountAccessTokenClaims;
    const issuer = environmentIssuer(environmentId);
    const now = Math.floor(Date.now() / 1000);

    if (
      claims.iss !== issuer ||
      claims.aud !== issuer ||
      claims.sub !== claims.client_id ||
      claims.exp <= now ||
      claims.iat > now + 60 ||
      claims.exp <= claims.iat ||
      claims.exp - claims.iat > ACCESS_TOKEN_TTL_SECONDS
    ) {
      return null;
    }

    const currentTime = new Date();
    const signingKey = await prisma.signingKey.findFirst({
      where: {
        environmentId,
        kid: header.kid,
        algorithm: ALGORITHM,
        OR: [
          { active: true },
          {
            active: false,
            rotatedAt: { gt: getRotationGracePeriodStart(currentTime) },
          },
        ],
      },
      select: {
        publicKey: true,
        active: true,
        rotatedAt: true,
        expiresAt: true,
      },
    });

    if (
      !signingKey ||
      !isSigningKeyValidForToken(signingKey, claims.iat, currentTime)
    ) {
      return null;
    }

    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${encodedHeader}.${encodedPayload}`);
    verifier.end();

    if (!verifier.verify(
      createPublicKey(signingKey.publicKey),
      decodeBase64url(encodedSignature),
    )) {
      return null;
    }

    const account = await prisma.serviceAccount.findFirst({
      where: {
        id: claims.service_account_id,
        environmentId,
        clientId: claims.client_id,
        revokedAt: null,
        OR: [
          { expiresAt: null },
          { expiresAt: { gt: currentTime } },
        ],
      },
      select: {
        id: true,
        clientId: true,
        environmentId: true,
        scopes: true,
        expiresAt: true,
        revokedAt: true,
      },
    });

    if (!account) return null;

    const currentScopes = validateOAuthScopeArray(account.scopes);
    if (currentScopes.join(" ") !== claims.scope) return null;

    return {
      claims,
      serviceAccount: account,
    };
  } catch {
    return null;
  }
}