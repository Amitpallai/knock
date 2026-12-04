import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { prisma } from "database";
import { issueAccessToken } from "../jwt/access-tokens";
import { createRefreshTokenInTransaction } from "../sessions/refresh-tokens";
import {
  validateOAuthScopeArray,
  type OAuthScope,
} from "./scopes";

const AUTHORIZATION_CODE_TTL_SECONDS = 5 * 60;
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type AuthorizationCodeErrorCode =
  | "INVALID_INPUT"
  | "REDIRECT_URI_NOT_ALLOWED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_AUTHORIZATION_CODE";

export class AuthorizationCodeError extends Error {
  constructor(
    message: string,
    public readonly code: AuthorizationCodeErrorCode,
  ) {
    super(message);
    this.name = "AuthorizationCodeError";
  }
}

const ALLOWED_MANAGEMENT_ROLES = ["OWNER", "ADMIN", "DEVELOPER"] as const;

type OAuthEnvironmentAccess = {
  id: string;
  application: {
    id: string;
    name: string;
    workspace: {
      members: Array<{ role: string }>;
    };
  };
};

function normalizeOAuthId(value: string, label: string) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 200
  ) {
    throw new AuthorizationCodeError(
      `A valid ${label} is required.`,
      "INVALID_INPUT",
    );
  }

  return value.trim();
}

async function getAccessibleOAuthEnvironment(
  userId: string,
  environmentId: string,
): Promise<OAuthEnvironmentAccess> {
  const environment = await prisma.environment.findFirst({
    where: {
      id: environmentId,
      application: {
        workspace: {
          members: {
            some: { userId },
          },
        },
      },
    },
    select: {
      id: true,
      application: {
        select: {
          id: true,
          name: true,
          workspace: {
            select: {
              members: {
                where: { userId },
                select: { role: true },
                take: 1,
              },
            },
          },
        },
      },
    },
  });

  if (!environment) {
    throw new AuthorizationCodeError(
      "Environment not found or access denied.",
      "NOT_FOUND",
    );
  }

  return environment as OAuthEnvironmentAccess;
}

function requireOAuthManagementRole(
  environment: OAuthEnvironmentAccess,
) {
  const role = environment.application.workspace.members[0]?.role;

  if (
    !role ||
    !ALLOWED_MANAGEMENT_ROLES.includes(
      role as (typeof ALLOWED_MANAGEMENT_ROLES)[number],
    )
  ) {
    throw new AuthorizationCodeError(
      "Your workspace role cannot manage OAuth redirect URIs.",
      "FORBIDDEN",
    );
  }
}

function hashAuthorizationCode(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

function createCodeChallenge(verifier: string): string {
  return createHash("sha256")
    .update(verifier, "ascii")
    .digest("base64url");
}

function isValidRedirectUri(uri: string): boolean {
  if (
    typeof uri !== "string" ||
    uri.length === 0 ||
    uri.length > 2048
  ) {
    return false;
  }

  try {
    const parsed = new URL(uri);

    if (
      parsed.username ||
      parsed.password ||
      parsed.hash ||
      parsed.href !== uri
    ) {
      return false;
    }

    if (parsed.protocol === "https:") {
      return true;
    }

    return (
      parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function isValidEnvironmentId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 200
  );
}

function validateScopes(
  scopes: readonly unknown[] | undefined,
): OAuthScope[] {
  try {
    return validateOAuthScopeArray(scopes ?? []);
  } catch {
    throw new AuthorizationCodeError(
      "The requested OAuth scopes are invalid.",
      "INVALID_INPUT",
    );
  }
}

function scopesMatch(
  first: readonly OAuthScope[],
  second: readonly OAuthScope[],
): boolean {
  return (
    first.length === second.length &&
    first.every((scope, index) => scope === second[index])
  );
}

export async function registerOAuthRedirectUri(input: {
  userId: string;
  environmentId: string;
  uri: string;
}) {
  const userId = normalizeOAuthId(input.userId, "user ID");
  const environmentId = normalizeOAuthId(
    input.environmentId,
    "environment ID",
  );

  if (!isValidRedirectUri(input.uri)) {
    throw new AuthorizationCodeError(
      "A valid HTTPS or local development redirect URI is required.",
      "INVALID_INPUT",
    );
  }

  const environment = await getAccessibleOAuthEnvironment(
    userId,
    environmentId,
  );

  requireOAuthManagementRole(environment);

  try {
    return await prisma.oAuthRedirectUri.create({
      data: {
        environmentId,
        uri: input.uri,
      },
      select: {
        id: true,
        environmentId: true,
        uri: true,
        createdAt: true,
      },
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new AuthorizationCodeError(
        "This redirect URI is already registered.",
        "INVALID_INPUT",
      );
    }

    throw error;
  }
}

export async function listOAuthRedirectUris(input: {
  userId: string;
  environmentId: string;
}) {
  const userId = normalizeOAuthId(input.userId, "user ID");
  const environmentId = normalizeOAuthId(
    input.environmentId,
    "environment ID",
  );

  await getAccessibleOAuthEnvironment(userId, environmentId);

  return prisma.oAuthRedirectUri.findMany({
    where: { environmentId },
    select: {
      id: true,
      environmentId: true,
      uri: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function deleteOAuthRedirectUri(input: {
  userId: string;
  environmentId: string;
  redirectUriId: string;
}) {
  const userId = normalizeOAuthId(input.userId, "user ID");
  const environmentId = normalizeOAuthId(
    input.environmentId,
    "environment ID",
  );
  const redirectUriId = normalizeOAuthId(
    input.redirectUriId,
    "redirect URI ID",
  );

  const environment = await getAccessibleOAuthEnvironment(
    userId,
    environmentId,
  );

  requireOAuthManagementRole(environment);

  const result = await prisma.oAuthRedirectUri.deleteMany({
    where: {
      id: redirectUriId,
      environmentId,
    },
  });

  return { deleted: result.count === 1 };
}

export async function createAuthorizationCode(input: {
  environmentId: string;
  userId: string;
  sessionId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes?: readonly OAuthScope[];
}) {
  if (
    !isValidEnvironmentId(input.environmentId) ||
    typeof input.userId !== "string" ||
    !input.userId.trim() ||
    typeof input.sessionId !== "string" ||
    !input.sessionId.trim() ||
    !isValidRedirectUri(input.redirectUri) ||
    typeof input.codeChallenge !== "string" ||
    !CODE_CHALLENGE_PATTERN.test(input.codeChallenge)
  ) {
    throw new AuthorizationCodeError(
      "Invalid authorization request.",
      "INVALID_INPUT",
    );
  }

  const scopes = validateScopes(input.scopes);
  const now = new Date();

  const [registeredUri, session] = await Promise.all([
    prisma.oAuthRedirectUri.findFirst({
      where: {
        environmentId: input.environmentId,
        uri: input.redirectUri,
      },
      select: { id: true },
    }),
    prisma.authSession.findFirst({
      where: {
        id: input.sessionId,
        environmentId: input.environmentId,
        userId: input.userId,
        revokedAt: null,
        expiresAt: { gt: now },
        user: {
          is: {
            environmentId: input.environmentId,
            disabledAt: null,
          },
        },
      },
      select: { id: true },
    }),
  ]);

  if (!registeredUri) {
    throw new AuthorizationCodeError(
      "The redirect URI is not registered for this environment.",
      "REDIRECT_URI_NOT_ALLOWED",
    );
  }

  if (!session) {
    throw new AuthorizationCodeError(
      "A valid authenticated session is required.",
      "INVALID_AUTHORIZATION_CODE",
    );
  }

  const code = randomBytes(32).toString("base64url");
  const codeHash = hashAuthorizationCode(code);
  const expiresAt = new Date(
    now.getTime() + AUTHORIZATION_CODE_TTL_SECONDS * 1000,
  );

  await prisma.authAuthorizationCode.create({
    data: {
      environmentId: input.environmentId,
      userId: input.userId,
      sessionId: input.sessionId,
      codeHash,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: "S256",
      scopes,
      expiresAt,
    },
  });

  // The raw code is returned once and is never stored.
  return {
    code,
    expiresAt,
  };
}

export async function redeemAuthorizationCode(input: {
  environmentId: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}) {
  if (
    !isValidEnvironmentId(input.environmentId) ||
    typeof input.code !== "string" ||
    input.code.length < 32 ||
    input.code.length > 128 ||
    typeof input.redirectUri !== "string" ||
    !isValidRedirectUri(input.redirectUri) ||
    typeof input.codeVerifier !== "string" ||
    !CODE_VERIFIER_PATTERN.test(input.codeVerifier)
  ) {
    throw new AuthorizationCodeError(
      "Invalid authorization-code exchange request.",
      "INVALID_INPUT",
    );
  }

  const codeHash = hashAuthorizationCode(input.code);
  const expectedChallenge = createCodeChallenge(input.codeVerifier);
  const now = new Date();

  function matchesChallenge(actualChallenge: string) {
    const actual = Buffer.from(actualChallenge, "ascii");
    const expected = Buffer.from(expectedChallenge, "ascii");

    return (
      actual.length === expected.length &&
      timingSafeEqual(actual, expected)
    );
  }

  // Phase 1: validate the code and session without consuming the code.
  const prepared = await prisma.$transaction(async (tx) => {
    const authorizationCode = await tx.authAuthorizationCode.findFirst({
      where: {
        codeHash,
        environmentId: input.environmentId,
        redirectUri: input.redirectUri,
        codeChallengeMethod: "S256",
        expiresAt: { gt: now },
        consumedAt: null,
      },
      select: {
        id: true,
        environmentId: true,
        userId: true,
        sessionId: true,
        codeChallenge: true,
        scopes: true,
      },
    });

    if (
      !authorizationCode ||
      !matchesChallenge(authorizationCode.codeChallenge)
    ) {
      return null;
    }

    let scopes: OAuthScope[];

    try {
      scopes = validateOAuthScopeArray(authorizationCode.scopes);
    } catch {
      return null;
    }

    const session = await tx.authSession.findFirst({
      where: {
        id: authorizationCode.sessionId,
        environmentId: authorizationCode.environmentId,
        userId: authorizationCode.userId,
        revokedAt: null,
        expiresAt: { gt: now },
        user: {
          is: {
            environmentId: authorizationCode.environmentId,
            disabledAt: null,
          },
        },
      },
      select: {
        expiresAt: true,
      },
    });

    if (!session) {
      return null;
    }

    return {
      authorizationCodeId: authorizationCode.id,
      environmentId: authorizationCode.environmentId,
      userId: authorizationCode.userId,
      sessionId: authorizationCode.sessionId,
      sessionExpiresAt: session.expiresAt,
      scopes,
    };
  });

  if (!prepared) {
    throw new AuthorizationCodeError(
      "The authorization code is invalid, expired, already used, or its PKCE verification failed.",
      "INVALID_AUTHORIZATION_CODE",
    );
  }

  // Sign outside the transaction. A signing/configuration failure leaves
  // the authorization code available for a subsequent exchange attempt.
  const token = await issueAccessToken({
    environmentId: prepared.environmentId,
    userId: prepared.userId,
    sessionId: prepared.sessionId,
    sessionExpiresAt: prepared.sessionExpiresAt,
    scopes: prepared.scopes,
  });

  // Phase 2: revalidate everything and atomically consume the code.
  const consumed = await prisma.$transaction(async (tx) => {
    const authorizationCode = await tx.authAuthorizationCode.findFirst({
      where: {
        id: prepared.authorizationCodeId,
        codeHash,
        environmentId: input.environmentId,
        redirectUri: input.redirectUri,
        codeChallengeMethod: "S256",
        expiresAt: { gt: new Date() },
        consumedAt: null,
      },
      select: {
        id: true,
        environmentId: true,
        userId: true,
        sessionId: true,
        codeChallenge: true,
        scopes: true,
      },
    });

    if (
      !authorizationCode ||
      !matchesChallenge(authorizationCode.codeChallenge)
    ) {
      return false;
    }

    let currentScopes: OAuthScope[];

    try {
      currentScopes = validateOAuthScopeArray(
        authorizationCode.scopes,
      );
    } catch {
      return false;
    }

    if (!scopesMatch(prepared.scopes, currentScopes)) {
      return false;
    }

    const session = await tx.authSession.findFirst({
      where: {
        id: authorizationCode.sessionId,
        environmentId: authorizationCode.environmentId,
        userId: authorizationCode.userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: {
          is: {
            environmentId: authorizationCode.environmentId,
            disabledAt: null,
          },
        },
      },
      select: {
        expiresAt: true,
      },
    });

    if (!session) {
      return false;
    }

    // Atomic compare-and-set: exactly one concurrent request can win.
    const result = await tx.authAuthorizationCode.updateMany({
      where: {
        id: authorizationCode.id,
        codeHash,
        environmentId: input.environmentId,
        redirectUri: input.redirectUri,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        consumedAt: new Date(),
      },
    });

    if (result.count !== 1) {
      return null;
    }

    const refresh = await createRefreshTokenInTransaction(tx, {
      environmentId: authorizationCode.environmentId,
      sessionId: authorizationCode.sessionId,
      sessionExpiresAt: session.expiresAt,
      scopes: currentScopes,
    });

    return refresh;
  });

  if (!consumed) {
    throw new AuthorizationCodeError(
      "The authorization code is invalid, expired, already used, or its session is no longer valid.",
      "INVALID_AUTHORIZATION_CODE",
    );
  }

  return {
    ...token,
    ...consumed,
    userId: prepared.userId,
  };
}