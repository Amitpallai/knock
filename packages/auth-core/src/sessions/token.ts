import { createHash, randomBytes } from "node:crypto";

const SESSION_TOKEN_BYTES = 32;

export interface GeneratedSessionToken {
  token: string;
  tokenHash: string;
}

export function hashSessionToken(token: string): string {
  if (typeof token !== "string" || token.length === 0) {
    throw new Error("Session token must not be empty.");
  }

  return createHash("sha256")
    .update(token, "utf8")
    .digest("hex");
}

export function generateSessionToken(): GeneratedSessionToken {
  const token = randomBytes(SESSION_TOKEN_BYTES).toString("base64url");

  return {
    token,
    tokenHash: hashSessionToken(token),
  };
}