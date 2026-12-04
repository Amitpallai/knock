import { createHash, randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { prisma } from "database";
import type { Prisma } from "database";
import { createSession } from "../sessions/create-session";
import { createMfaChallenge } from "../mfa/challenges";
import { assertSsoNotRequired } from "../organizations/sso-config";
import { consumeRateLimit } from "../redis/rate-limit";
import { getRedisClient } from "../redis/client";
import type { PasswordlessOAuthContext } from "../users/passwordless";

const CHALLENGE_TTL_SECONDS = 5 * 60;
const CHALLENGE_KEY_PREFIX = "knock:passkey:";
const CONSUME_CHALLENGE_SCRIPT = `
local value = redis.call("GET", KEYS[1])
if value then
  redis.call("DEL", KEYS[1])
end
return value
`;

type ChallengeState = {
  kind: "registration" | "authentication";
  environmentId: string;
  userId?: string;
  challenge: string;
  rpId: string;
  origin: string;
  context?: PasswordlessOAuthContext;
};

type PasskeyOptions = {
  rpId: string;
  origin: string;
};

export class PasskeyError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "CONFIGURATION"
      | "INVALID_INPUT"
      | "INVALID_CHALLENGE"
      | "INVALID_RESPONSE"
      | "RATE_LIMITED"
      | "USER_NOT_FOUND"
      | "ALREADY_REGISTERED",
  ) {
    super(message);
    this.name = "PasskeyError";
  }
}

function hashValue(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function getPasskeyOptions(requestOrigin?: string): PasskeyOptions {
  const rpId = process.env.PASSKEY_RP_ID?.trim().toLowerCase();
  const originValue = process.env.PASSKEY_ORIGIN?.trim();

  if (!rpId || !originValue) {
    throw new PasskeyError(
      "Passkey sign-in is not configured.",
      "CONFIGURATION",
    );
  }

  let origin: URL;

  try {
    origin = new URL(originValue);
  } catch {
    throw new PasskeyError(
      "PASSKEY_ORIGIN must be a valid origin.",
      "CONFIGURATION",
    );
  }

  const isLocalhost =
    origin.hostname === "localhost" ||
    origin.hostname === "127.0.0.1" ||
    origin.hostname === "[::1]";
  const isRpHost =
    origin.hostname === rpId || origin.hostname.endsWith(`.${rpId}`);

  if (
    origin.origin !== originValue ||
    (requestOrigin !== undefined && requestOrigin !== origin.origin) ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    (origin.protocol !== "https:" &&
      !(origin.protocol === "http:" && isLocalhost)) ||
    (!isRpHost && !(isLocalhost && rpId === "localhost")) ||
    (process.env.NODE_ENV === "production" && origin.protocol !== "https:")
  ) {
    throw new PasskeyError(
      "PASSKEY_ORIGIN and PASSKEY_RP_ID are inconsistent.",
      "CONFIGURATION",
    );
  }

  return { rpId, origin: origin.origin };
}

async function enforcePasskeyLimit(
  namespace: string,
  environmentId: string,
  identifier: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const result = await consumeRateLimit({
    namespace,
    identifier: `${environmentId}:${identifier}`,
    limit,
    windowSeconds,
  });

  if (!result.allowed) {
    throw new PasskeyError(
      "Too many passkey attempts. Please try again later.",
      "RATE_LIMITED",
    );
  }
}

async function saveChallenge(state: ChallengeState): Promise<string> {
  const redis = getRedisClient();

  if (redis.status === "wait") {
    await redis.connect();
  }

  const requestId = randomBytes(32).toString("base64url");
  const result = await redis.set(
    `${CHALLENGE_KEY_PREFIX}${hashValue(requestId)}`,
    JSON.stringify(state),
    "EX",
    CHALLENGE_TTL_SECONDS,
    "NX",
  );

  if (result !== "OK") {
    throw new Error("Unable to create a passkey challenge.");
  }

  return requestId;
}

async function consumeChallenge(requestId: string): Promise<ChallengeState> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(requestId)) {
    throw new PasskeyError(
      "The passkey challenge is invalid or expired.",
      "INVALID_CHALLENGE",
    );
  }

  const redis = getRedisClient();

  if (redis.status === "wait") {
    await redis.connect();
  }

  const value = await redis.eval(
    CONSUME_CHALLENGE_SCRIPT,
    1,
    `${CHALLENGE_KEY_PREFIX}${hashValue(requestId)}`,
  );

  if (typeof value !== "string") {
    throw new PasskeyError(
      "The passkey challenge is invalid, expired, or already used.",
      "INVALID_CHALLENGE",
    );
  }

  try {
    return JSON.parse(value) as ChallengeState;
  } catch {
    throw new PasskeyError(
      "The passkey challenge is invalid.",
      "INVALID_CHALLENGE",
    );
  }
}

function getTransports(value: Prisma.JsonValue | null): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const transports = value.filter(
    (item): item is string => typeof item === "string",
  );

  return transports.length > 0 ? transports : undefined;
}

function getContextRecord(
  context: PasswordlessOAuthContext | undefined,
): Record<string, unknown> | undefined {
  return context ? { ...context } : undefined;
}

export async function listUserPasskeys(environmentId: string, userId: string) {
  return prisma.authPasskey.findMany({
    where: { environmentId, userId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      deviceType: true,
      backedUp: true,
      createdAt: true,
      lastUsedAt: true,
    },
  });
}

export async function removeUserPasskey(input: {
  environmentId: string;
  userId: string;
  passkeyId: string;
}): Promise<boolean> {
  const deleted = await prisma.authPasskey.deleteMany({
    where: {
      id: input.passkeyId,
      environmentId: input.environmentId,
      userId: input.userId,
    },
  });

  return deleted.count === 1;
}

export async function startPasskeyRegistration(input: {
  environmentId: string;
  userId: string;
  origin: string;
}) {
  const options = getPasskeyOptions(input.origin);

  await enforcePasskeyLimit(
    "passkey:register",
    input.environmentId,
    input.userId,
    10,
    3600,
  );

  const user = await prisma.authUser.findFirst({
    where: {
      id: input.userId,
      environmentId: input.environmentId,
      disabledAt: null,
    },
    select: {
      id: true,
      email: true,
      username: true,
      firstName: true,
      lastName: true,
      passkeys: {
        select: {
          credentialId: true,
          transports: true,
        },
      },
    },
  });

  if (!user) {
    throw new PasskeyError("User not found.", "USER_NOT_FOUND");
  }

  const registrationOptions = await generateRegistrationOptions({
    rpName: "Knock",
    rpID: options.rpId,
    userID: Buffer.from(user.id, "utf8"),
    userName: user.email ?? user.username ?? user.id,
    userDisplayName:
      [user.firstName, user.lastName].filter(Boolean).join(" ") ||
      user.email ||
      user.username ||
      user.id,
    attestationType: "none",
    excludeCredentials: user.passkeys.map((passkey) => ({
      id: passkey.credentialId,
      transports: getTransports(passkey.transports),
    })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });

  const requestId = await saveChallenge({
    kind: "registration",
    environmentId: input.environmentId,
    userId: input.userId,
    challenge: registrationOptions.challenge,
    ...options,
  });

  return { requestId, options: registrationOptions };
}

export async function verifyPasskeyRegistration(input: {
  environmentId: string;
  userId: string;
  requestId: string;
  response: RegistrationResponseJSON;
  name?: string;
}) {
  const challenge = await consumeChallenge(input.requestId);

  if (
    challenge.kind !== "registration" ||
    challenge.environmentId !== input.environmentId ||
    challenge.userId !== input.userId
  ) {
    throw new PasskeyError(
      "The passkey challenge is invalid, expired, or already used.",
      "INVALID_CHALLENGE",
    );
  }

  const name = input.name?.trim() || "Passkey";

  if (name.length > 100) {
    throw new PasskeyError(
      "Passkey name must be at most 100 characters.",
      "INVALID_INPUT",
    );
  }

  let verification;

  try {
    verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: challenge.origin,
      expectedRPID: challenge.rpId,
      requireUserVerification: true,
    });
  } catch {
    throw new PasskeyError(
      "The passkey could not be verified.",
      "INVALID_RESPONSE",
    );
  }

  if (!verification.verified) {
    throw new PasskeyError(
      "The passkey could not be verified.",
      "INVALID_RESPONSE",
    );
  }

  const { credential, credentialDeviceType, credentialBackedUp } =
    verification.registrationInfo;

  try {
    return await prisma.authPasskey.create({
      data: {
        environmentId: input.environmentId,
        userId: input.userId,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        transports: credential.transports
          ? (credential.transports as Prisma.InputJsonValue)
          : undefined,
        deviceType: credentialDeviceType,
        backedUp: credentialBackedUp,
        name,
      },
      select: {
        id: true,
        name: true,
        deviceType: true,
        backedUp: true,
        createdAt: true,
        lastUsedAt: true,
      },
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new PasskeyError(
        "This passkey is already registered.",
        "ALREADY_REGISTERED",
      );
    }

    throw error;
  }
}

export async function startPasskeyAuthentication(input: {
  environmentId: string;
  context: PasswordlessOAuthContext;
  origin: string;
  ipAddress?: string;
}) {
  if (input.context.environmentId !== input.environmentId) {
    throw new PasskeyError(
      "The authorization request is invalid.",
      "INVALID_INPUT",
    );
  }

  const options = getPasskeyOptions(input.origin);

  await enforcePasskeyLimit(
    "passkey:authenticate",
    input.environmentId,
    input.ipAddress || "unknown",
    60,
    900,
  );

  const authenticationOptions = await generateAuthenticationOptions({
    rpID: options.rpId,
    userVerification: "required",
  });

  const requestId = await saveChallenge({
    kind: "authentication",
    environmentId: input.environmentId,
    challenge: authenticationOptions.challenge,
    context: input.context,
    ...options,
  });

  return { requestId, options: authenticationOptions };
}

export async function verifyPasskeyAuthentication(input: {
  requestId: string;
  response: AuthenticationResponseJSON;
  ipAddress?: string;
  userAgent?: string;
}) {
  const challenge = await consumeChallenge(input.requestId);

  if (
    challenge.kind !== "authentication" ||
    !challenge.context ||
    challenge.context.environmentId !== challenge.environmentId
  ) {
    throw new PasskeyError(
      "The passkey challenge is invalid, expired, or already used.",
      "INVALID_CHALLENGE",
    );
  }

  await enforcePasskeyLimit(
    "passkey:verify",
    challenge.environmentId,
    input.ipAddress || "unknown",
    20,
    900,
  );

  if (input.response.id !== input.response.rawId) {
    throw new PasskeyError(
      "The passkey could not be verified.",
      "INVALID_RESPONSE",
    );
  }

  const passkey = await prisma.authPasskey.findFirst({
    where: {
      environmentId: challenge.environmentId,
      credentialId: input.response.id,
    },
    select: {
      id: true,
      credentialId: true,
      publicKey: true,
      counter: true,
      transports: true,
      userId: true,
      user: {
        select: {
          id: true,
          environmentId: true,
          disabledAt: true,
          normalizedEmail: true,
          mfaCredential: { select: { enabledAt: true } },
        },
      },
    },
  });

  if (!passkey || passkey.user.disabledAt) {
    throw new PasskeyError(
      "The passkey could not be verified.",
      "INVALID_RESPONSE",
    );
  }

  if (passkey.user.normalizedEmail) {
    await assertSsoNotRequired({
      environmentId: challenge.environmentId,
      email: passkey.user.normalizedEmail,
    });
  }

  const expectedUserHandle = Buffer.from(passkey.userId, "utf8").toString(
    "base64url",
  );

  if (input.response.response.userHandle !== expectedUserHandle) {
    throw new PasskeyError(
      "The passkey could not be verified.",
      "INVALID_RESPONSE",
    );
  }

  let verification;

  try {
    verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: challenge.origin,
      expectedRPID: challenge.rpId,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId,
        publicKey: Buffer.from(passkey.publicKey, "base64url"),
        counter: passkey.counter,
        transports: getTransports(passkey.transports),
      },
    });
  } catch {
    throw new PasskeyError(
      "The passkey could not be verified.",
      "INVALID_RESPONSE",
    );
  }

  if (!verification.verified) {
    throw new PasskeyError(
      "The passkey could not be verified.",
      "INVALID_RESPONSE",
    );
  }

  const updated = await prisma.authPasskey.updateMany({
    where: {
      id: passkey.id,
      counter: passkey.counter,
    },
    data: {
      counter: verification.authenticationInfo.newCounter,
      deviceType: verification.authenticationInfo.credentialDeviceType,
      backedUp: verification.authenticationInfo.credentialBackedUp,
      lastUsedAt: new Date(),
    },
  });

  if (updated.count !== 1) {
    throw new PasskeyError(
      "The passkey assertion was already used.",
      "INVALID_RESPONSE",
    );
  }

  if (passkey.user.mfaCredential?.enabledAt) {
    const mfaChallenge = await createMfaChallenge({
      environmentId: passkey.user.environmentId,
      userId: passkey.userId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      context: getContextRecord(challenge.context),
    });

    return {
      mfaRequired: true as const,
      challengeToken: mfaChallenge.challengeToken,
      expiresIn: mfaChallenge.expiresIn,
      context: challenge.context,
    };
  }

  const session = await createSession({
    environmentId: passkey.user.environmentId,
    userId: passkey.userId,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  return {
    mfaRequired: false as const,
    session,
    context: challenge.context,
  };
}
