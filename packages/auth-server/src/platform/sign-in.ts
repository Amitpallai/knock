import { randomBytes } from "node:crypto";
import { prisma } from "database";
import {
  hashPassword,
  verifyPassword,
} from "@knock/auth-core";
import { createPlatformSession } from "./create-platform-session";
import { consumeRateLimit } from "../redis/rate-limit";

const DUMMY_PASSWORD_HASH = await hashPassword(
  randomBytes(32).toString("base64url"),
);

const EMAIL_LIMIT = 5;
const EMAIL_WINDOW_SECONDS = 900;
const IP_LIMIT = 30;
const IP_WINDOW_SECONDS = 900;

export class PlatformAuthenticationError extends Error {
  constructor() {
    super("Invalid email or password.");
    this.name = "PlatformAuthenticationError";
  }
}

export async function signInPlatform(input: {
  email: string;
  password: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  if (
    typeof input.email !== "string" ||
    typeof input.password !== "string" ||
    !input.email.trim() ||
    !input.password ||
    Buffer.byteLength(input.password, "utf8") > 1024
  ) {
    throw new PlatformAuthenticationError();
  }

  const email = input.email.trim().toLowerCase();

  if (email.length > 320) {
    throw new PlatformAuthenticationError();
  }

  const emailLimit = await consumeRateLimit({
    namespace: "platform-sign-in:email",
    identifier: email,
    limit: EMAIL_LIMIT,
    windowSeconds: EMAIL_WINDOW_SECONDS,
  });

  if (!emailLimit.allowed) {
    throw new Error("RATE_LIMITED");
  }

  if (input.ipAddress) {
    const ipLimit = await consumeRateLimit({
      namespace: "platform-sign-in:ip",
      identifier: input.ipAddress,
      limit: IP_LIMIT,
      windowSeconds: IP_WINDOW_SECONDS,
    });

    if (!ipLimit.allowed) {
      throw new Error("RATE_LIMITED");
    }
  }

  const user = await prisma.platformUser.findUnique({
    where: { normalizedEmail: email },
    select: {
      id: true,
      email: true,
      name: true,
      imageUrl: true,
      emailVerifiedAt: true,
      passwordCredential: {
        select: {
          passwordHash: true,
        },
      },
    },
  });

  const passwordHash =
    user?.passwordCredential?.passwordHash ?? DUMMY_PASSWORD_HASH;

  const passwordValid = await verifyPassword(
    input.password,
    passwordHash,
  );

  if (!user || !user.passwordCredential || !passwordValid) {
    throw new PlatformAuthenticationError();
  }

  const session = await createPlatformSession({
    userId: user.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      imageUrl: user.imageUrl,
      emailVerifiedAt: user.emailVerifiedAt,
    },
    session,
  };
}
