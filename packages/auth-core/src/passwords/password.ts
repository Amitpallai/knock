import argon2 from "argon2";

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

const MAX_PASSWORD_BYTES = 1024;

function validatePassword(password: string): void {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Password must not be empty.");
  }

  const byteLength = new TextEncoder().encode(password).length;

  if (byteLength > MAX_PASSWORD_BYTES) {
    throw new Error("Password exceeds the maximum allowed length.");
  }
}

export async function hashPassword(password: string): Promise<string> {
  validatePassword(password);

  return argon2.hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  password: string,
  passwordHash: string,
): Promise<boolean> {
  if (
    typeof password !== "string" ||
    typeof passwordHash !== "string" ||
    passwordHash.length === 0
  ) {
    return false;
  }

  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) {
    return false;
  }

  try {
    return await argon2.verify(passwordHash, password);
  } catch {
    return false;
  }
}