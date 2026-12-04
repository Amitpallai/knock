import {
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";

import { prisma } from "database";
import {
  issueAccessToken,
} from "../jwt/access-tokens";
import {
  validateOAuthScopeArray,
  type OAuthScope,
} from "../oauth/scopes";

const DEFAULT_REFRESH_TTL_SECONDS = 60 * 60 * 24 * 30;
const MAX_REFRESH_TTL_SECONDS = 60 * 60 * 24 * 90;

export class RefreshTokenError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "INVALID_INPUT"
      | "INVALID_GRANT"
      | "SESSION_REVOKED",
  ) {
    super(message);
    this.name = "RefreshTokenError";
  }
}

function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}


type RefreshTokenTransaction = {
  authRefreshToken: {
    create(args: {
      data: {
        environmentId: string;
        sessionId: string;
        familyId: string;
        tokenHash: string;
        scopes: OAuthScope[];
        expiresAt: Date;
      };
    }): Promise<unknown>;
  };
};

export async function createRefreshTokenInTransaction(
  tx: RefreshTokenTransaction,
  input: {
    environmentId: string;
    sessionId: string;
    sessionExpiresAt: Date;
    scopes: readonly OAuthScope[];
  },
) {
  let scopes: OAuthScope[];

  try {
    scopes = validateOAuthScopeArray(input.scopes);
  } catch {
    throw new RefreshTokenError(
      "Invalid refresh-token scopes.",
      "INVALID_INPUT",
    );
  }

  const now = new Date();
  const expiresAt = new Date(
    Math.min(
      now.getTime() + DEFAULT_REFRESH_TTL_SECONDS * 1000,
      input.sessionExpiresAt.getTime(),
    ),
  );

  if (expiresAt.getTime() <= now.getTime()) {
    throw new RefreshTokenError(
      "The session is no longer active.",
      "SESSION_REVOKED",
    );
  }

  const refreshToken = generateRefreshToken();

  await tx.authRefreshToken.create({
    data: {
      environmentId: input.environmentId,
      sessionId: input.sessionId,
      familyId: randomUUID(),
      tokenHash: hashRefreshToken(refreshToken),
      scopes,
      expiresAt,
    },
  });

  return {
    refreshToken,
    refreshExpiresAt: expiresAt,
    refreshExpiresIn: Math.max(
      0,
      Math.floor((expiresAt.getTime() - now.getTime()) / 1000),
    ),
  };
}
function validateTtl(ttlSeconds: number): void {
  if (
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds <= 0 ||
    ttlSeconds > MAX_REFRESH_TTL_SECONDS
  ) {
    throw new RefreshTokenError(
      "Invalid refresh-token lifetime.",
      "INVALID_INPUT",
    );
  }
}

export async function createRefreshToken(input: {
  environmentId: string;
  sessionId: string;
  scopes?: readonly OAuthScope[];
  ttlSeconds?: number;
}) {
  const ttlSeconds =
    input.ttlSeconds ?? DEFAULT_REFRESH_TTL_SECONDS;

  if (!input.environmentId || !input.sessionId) {
    throw new RefreshTokenError(
      "Environment and session IDs are required.",
      "INVALID_INPUT",
    );
  }

  validateTtl(ttlSeconds);

  let scopes: OAuthScope[];

  try {
    scopes = validateOAuthScopeArray(input.scopes ?? []);
  } catch {
    throw new RefreshTokenError(
      "Invalid refresh-token scopes.",
      "INVALID_INPUT",
    );
  }

  const now = new Date();

  const session = await prisma.authSession.findFirst({
    where: {
      id: input.sessionId,
      environmentId: input.environmentId,
      revokedAt: null,
      expiresAt: { gt: now },
      user: {
        is: {
          environmentId: input.environmentId,
          disabledAt: null,
          emailVerifiedAt: { not: null },
        },
      },
    },
    select: {
      id: true,
      expiresAt: true,
    },
  });

  if (!session) {
    throw new RefreshTokenError(
      "The session is no longer active.",
      "SESSION_REVOKED",
    );
  }

  const token = generateRefreshToken();
  const expiresAt = new Date(
    Math.min(
      now.getTime() + ttlSeconds * 1000,
      session.expiresAt.getTime(),
    ),
  );

  await prisma.authRefreshToken.create({
    data: {
      environmentId: input.environmentId,
      sessionId: session.id,
      familyId: randomUUID(),
      tokenHash: hashRefreshToken(token),
      scopes,
      expiresAt,
    },
  });

  return {
    refreshToken: token,
    expiresAt,
    expiresIn: Math.max(
      0,
      Math.floor((expiresAt.getTime() - now.getTime()) / 1000),
    ),
  };
}

export async function rotateRefreshToken(input: {
  environmentId: string;
  refreshToken: string;
}) {
  if (
    !input.environmentId ||
    typeof input.refreshToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.refreshToken)
  ) {
    throw new RefreshTokenError(
      "The refresh-token request is invalid.",
      "INVALID_INPUT",
    );
  }

  const tokenHash = hashRefreshToken(input.refreshToken);
  const now = new Date();

  const existing = await prisma.authRefreshToken.findUnique({
    where: { tokenHash },
    include: {
      session: {
        select: {
          id: true,
          environmentId: true,
          userId: true,
          expiresAt: true,
          revokedAt: true,
          user: {
            select: {
              disabledAt: true,
              emailVerifiedAt: true,
            },
          },
        },
      },
    },
  });

  if (!existing || existing.environmentId !== input.environmentId) {
    throw new RefreshTokenError(
      "The refresh token is invalid or expired.",
      "INVALID_GRANT",
    );
  }

  // Reuse of a consumed token is treated as token theft.
  if (existing.consumedAt || existing.revokedAt) {
    await prisma.$transaction(async (tx) => {
      await tx.authSession.updateMany({
        where: {
          id: existing.sessionId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      await tx.authRefreshToken.updateMany({
        where: {
          environmentId: input.environmentId,
          familyId: existing.familyId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
    });

    throw new RefreshTokenError(
      "Refresh-token reuse detected. The session has been revoked.",
      "SESSION_REVOKED",
    );
  }

  if (
    existing.expiresAt <= now ||
    existing.session.revokedAt ||
    existing.session.expiresAt <= now ||
    existing.session.user.disabledAt ||
    !existing.session.user.emailVerifiedAt
  ) {
    throw new RefreshTokenError(
      "The refresh token is invalid or expired.",
      "INVALID_GRANT",
    );
  }

  const scopes = validateOAuthScopeArray(existing.scopes);
  const nextToken = generateRefreshToken();
  const nextExpiresAt = new Date(
    Math.min(
      now.getTime() + DEFAULT_REFRESH_TTL_SECONDS * 1000,
      existing.session.expiresAt.getTime(),
    ),
  );

  // Sign before consuming the old token. A signing failure must not
  // strand the user with a consumed refresh token.
  const access = await issueAccessToken({
    environmentId: input.environmentId,
    userId: existing.session.userId,
    sessionId: existing.sessionId,
    sessionExpiresAt: existing.session.expiresAt,
    scopes,
  });

  const rotation = await prisma.$transaction(async (tx) => {
    const consumed = await tx.authRefreshToken.updateMany({
      where: {
        id: existing.id,
        consumedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });

    if (consumed.count !== 1) {
      await tx.authSession.updateMany({
        where: {
          id: existing.sessionId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      await tx.authRefreshToken.updateMany({
        where: {
          environmentId: input.environmentId,
          familyId: existing.familyId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      return false;
    }

    await tx.authRefreshToken.create({
      data: {
        environmentId: input.environmentId,
        sessionId: existing.sessionId,
        familyId: existing.familyId,
        tokenHash: hashRefreshToken(nextToken),
        scopes,
        expiresAt: nextExpiresAt,
      },
    });

    return true;
  });

  if (!rotation) {
    throw new RefreshTokenError(
      "Refresh-token reuse detected. The session has been revoked.",
      "SESSION_REVOKED",
    );
  }

  return {
    accessToken: access.accessToken,
    tokenType: "Bearer" as const,
    expiresIn: access.expiresIn,
    refreshToken: nextToken,
    refreshExpiresIn: Math.max(
      0,
      Math.floor((nextExpiresAt.getTime() - now.getTime()) / 1000),
    ),
  };
}

export async function revokeRefreshToken(input: {
  environmentId: string;
  refreshToken: string;
}): Promise<boolean> {
  if (
    !input.environmentId ||
    typeof input.refreshToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.refreshToken)
  ) {
    return false;
  }

  const tokenHash = hashRefreshToken(input.refreshToken);

  const existing = await prisma.authRefreshToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      sessionId: true,
      environmentId: true,
      familyId: true,
    },
  });

  if (!existing || existing.environmentId !== input.environmentId) {
    return false;
  }

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.authSession.updateMany({
      where: {
        id: existing.sessionId,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });

    await tx.authRefreshToken.updateMany({
      where: {
        environmentId: input.environmentId,
        familyId: existing.familyId,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });
  });

  return true;
}