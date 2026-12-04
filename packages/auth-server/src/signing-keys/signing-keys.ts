import {
  createCipheriv,
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";

const ALGORITHM = "RS256" as const;
const ROTATED_KEY_GRACE_PERIOD_MS = 5 * 60 * 1000;

export type SigningKeyErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONFIGURATION";

export class SigningKeyError extends Error {
  constructor(
    message: string,
    public readonly code: SigningKeyErrorCode,
  ) {
    super(message);
    this.name = "SigningKeyError";
  }
}

type EnvironmentAccess = {
  id: string;
  application: {
    id: string;
    name: string;
    workspace: {
      members: Array<{ role: string }>;
    };
  };
};

function normalizeId(value: string, label: string) {
  if (typeof value !== "string" || !value.trim() || value.length > 200) {
    throw new SigningKeyError(`A valid ${label} is required.`, "INVALID_INPUT");
  }
  return value.trim();
}

async function getAccessibleEnvironment(userId: string, environmentId: string) {
  const environment = await prisma.environment.findFirst({
    where: {
      id: environmentId,
      application: {
        workspace: {
          members: { some: { userId } },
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
    throw new SigningKeyError(
      "Environment not found or access denied.",
      "NOT_FOUND",
    );
  }

  return environment as EnvironmentAccess;
}

function requireManagementRole(environment: EnvironmentAccess) {
  const role = environment.application.workspace.members[0]?.role;
  if (!role || !hasWorkspacePermission(role, "signing_keys.manage")) {
    throw new SigningKeyError(
      "Your workspace role cannot manage signing keys.",
      "FORBIDDEN",
    );
  }
}

function getEncryptionKey() {
  const encoded = process.env.KNOCK_SIGNING_KEY_ENCRYPTION_KEY;
  if (!encoded) {
    throw new SigningKeyError(
      "Signing-key encryption is not configured. Set KNOCK_SIGNING_KEY_ENCRYPTION_KEY.",
      "CONFIGURATION",
    );
  }

  let key: Buffer;
  try {
    key = Buffer.from(encoded, "base64");
  } catch {
    throw new SigningKeyError(
      "Signing-key encryption configuration is invalid.",
      "CONFIGURATION",
    );
  }

  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new SigningKeyError(
      "KNOCK_SIGNING_KEY_ENCRYPTION_KEY must be a base64-encoded 32-byte key.",
      "CONFIGURATION",
    );
  }
  return key;
}

function encryptPrivateKey(privateKey: string) {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(privateKey, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

function generateSigningMaterial() {
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  return {
    kid: randomUUID(),
    publicKey: pair.publicKey,
    privateKeyEncrypted: encryptPrivateKey(pair.privateKey),
  };
}

function signingKeyMetadata<T extends {
  id: string;
  kid: string;
  algorithm: string;
  active: boolean;
  createdAt: Date;
  expiresAt: Date | null;
  rotatedAt: Date | null;
}>(key: T) {
  return {
    id: key.id,
    kid: key.kid,
    algorithm: key.algorithm,
    active: key.active,
    createdAt: key.createdAt,
    expiresAt: key.expiresAt,
    rotatedAt: key.rotatedAt,
  };
}

const metadataSelect = {
  id: true,
  kid: true,
  algorithm: true,
  active: true,
  createdAt: true,
  expiresAt: true,
  rotatedAt: true,
} as const;

export async function listSigningKeys(input: {
  userId: string;
  environmentId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const environment = await getAccessibleEnvironment(userId, environmentId);

  const signingKeys = await prisma.signingKey.findMany({
    where: { environmentId },
    select: metadataSelect,
    orderBy: { createdAt: "desc" },
  });

  return {
    environment: {
      id: environment.id,
      applicationId: environment.application.id,
      applicationName: environment.application.name,
    },
    signingKeys: signingKeys.map(signingKeyMetadata),
  };
}

export async function createSigningKey(input: {
  userId: string;
  environmentId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const material = generateSigningMaterial();
  const signingKey = await prisma.signingKey.create({
    data: {
      environmentId,
      kid: material.kid,
      algorithm: ALGORITHM,
      publicKey: material.publicKey,
      privateKeyEncrypted: material.privateKeyEncrypted,
      active: true,
    },
    select: metadataSelect,
  });

  return { signingKey: signingKeyMetadata(signingKey) };
}

export async function rotateSigningKey(input: {
  userId: string;
  environmentId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const material = generateSigningMaterial();
  const now = new Date();

  const signingKey = await prisma.$transaction(async (tx) => {
    await tx.signingKey.updateMany({
      where: { environmentId, active: true },
      data: { active: false, rotatedAt: now },
    });

    return tx.signingKey.create({
      data: {
        environmentId,
        kid: material.kid,
        algorithm: ALGORITHM,
        publicKey: material.publicKey,
        privateKeyEncrypted: material.privateKeyEncrypted,
        active: true,
      },
      select: metadataSelect,
    });
  });

  return { signingKey: signingKeyMetadata(signingKey) };
}

export async function deactivateSigningKey(input: {
  userId: string;
  environmentId: string;
  signingKeyId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const environmentId = normalizeId(input.environmentId, "environment ID");
  const signingKeyId = normalizeId(input.signingKeyId, "signing key ID");
  const environment = await getAccessibleEnvironment(userId, environmentId);
  requireManagementRole(environment);

  const existing = await prisma.signingKey.findFirst({
    where: { id: signingKeyId, environmentId, active: true },
    select: { id: true },
  });

  if (!existing) {
    throw new SigningKeyError("Active signing key not found.", "NOT_FOUND");
  }

  const result = await prisma.signingKey.updateMany({
    where: { id: signingKeyId, environmentId, active: true },
    data: { active: false, rotatedAt: null },
  });

  if (result.count !== 1) {
    throw new SigningKeyError("Signing key is no longer active.", "NOT_FOUND");
  }

  return { success: true };
}

export async function getEnvironmentJwks(environmentIdInput: string) {
  const environmentId = normalizeId(environmentIdInput, "environment ID");
  const now = new Date();
  const rotationGracePeriodStart = new Date(
    now.getTime() - ROTATED_KEY_GRACE_PERIOD_MS,
  );

  const signingKeys = await prisma.signingKey.findMany({
    where: {
      environmentId,
      OR: [
        { active: true },
        {
          rotatedAt: { gt: rotationGracePeriodStart },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      ],
    },
    select: {
      kid: true,
      algorithm: true,
      publicKey: true,
    },
    orderBy: { createdAt: "desc" },
  });

  const keys = signingKeys.map((key) => {
    if (key.algorithm !== ALGORITHM) {
      throw new SigningKeyError("Unsupported signing-key algorithm.", "CONFIGURATION");
    }

    const jwk = createPublicKey(key.publicKey).export({ format: "jwk" });
    if (jwk.kty !== "RSA" || !jwk.n || !jwk.e) {
      throw new SigningKeyError("Stored public signing key is invalid.", "CONFIGURATION");
    }

    return {
      kty: "RSA",
      use: "sig",
      alg: ALGORITHM,
      kid: key.kid,
      n: jwk.n,
      e: jwk.e,
    };
  });

  return { keys };
}