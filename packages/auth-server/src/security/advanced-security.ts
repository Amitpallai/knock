import { createHash } from "node:crypto";
import { prisma } from "database";

export type SecurityPolicy = {
  passwordBreachProtectionEnabled: boolean;
  bruteForceProtectionEnabled: boolean;
  suspiciousLoginProtectionEnabled: boolean;
  loginNotificationsEnabled: boolean;
  trustedDevicesEnabled: boolean;
  impossibleTravelEnabled: boolean;
  ipReputationProtectionEnabled: boolean;
  botProtectionEnabled: boolean;
  adaptiveMfaEnabled: boolean;
  adaptiveMfaRiskThreshold: number;
  requireHardwareSecurityKey: boolean;
  webauthnResidentKeyPolicy: string;
  webauthnUserVerificationPolicy: string;
};

export class AdvancedSecurityError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "IP_BLOCKED"
      | "BOT_PROTECTION"
      | "COMPROMISED_PASSWORD"
      | "INVALID_INPUT",
  ) {
    super(message);
    this.name = "AdvancedSecurityError";
  }
}

export async function getSecurityPolicy(
  environmentId: string,
): Promise<SecurityPolicy> {
  const environment = await prisma.environment.findUnique({
    where: { id: environmentId },
    select: {
      passwordBreachProtectionEnabled: true,
      bruteForceProtectionEnabled: true,
      suspiciousLoginProtectionEnabled: true,
      loginNotificationsEnabled: true,
      trustedDevicesEnabled: true,
      impossibleTravelEnabled: true,
      ipReputationProtectionEnabled: true,
      botProtectionEnabled: true,
      adaptiveMfaEnabled: true,
      adaptiveMfaRiskThreshold: true,
      requireHardwareSecurityKey: true,
      webauthnResidentKeyPolicy: true,
      webauthnUserVerificationPolicy: true,
    },
  });

  if (!environment) {
    throw new AdvancedSecurityError(
      "Environment not found.",
      "INVALID_INPUT",
    );
  }
  return environment;
}

export async function updateSecurityPolicy(input: {
  environmentId: string;
  policy: Partial<SecurityPolicy>;
}) {
  const updates: Partial<SecurityPolicy> = {};
  for (const [key, value] of Object.entries(input.policy) as Array<
    [keyof SecurityPolicy, unknown]
  >) {
    if (typeof value === "boolean") updates[key as keyof SecurityPolicy] = value as never;
    if (
      key === "adaptiveMfaRiskThreshold" &&
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= 100
    ) updates.adaptiveMfaRiskThreshold = value;
  }

  if (
    typeof input.policy.webauthnResidentKeyPolicy === "string" &&
    ["discouraged", "preferred", "required"].includes(
      input.policy.webauthnResidentKeyPolicy,
    )
  ) updates.webauthnResidentKeyPolicy = input.policy.webauthnResidentKeyPolicy;
  if (
    typeof input.policy.webauthnUserVerificationPolicy === "string" &&
    ["discouraged", "preferred", "required"].includes(
      input.policy.webauthnUserVerificationPolicy,
    )
  ) updates.webauthnUserVerificationPolicy = input.policy.webauthnUserVerificationPolicy;

  return prisma.environment.update({
    where: { id: input.environmentId },
    data: updates,
    select: {
      passwordBreachProtectionEnabled: true,
      bruteForceProtectionEnabled: true,
      suspiciousLoginProtectionEnabled: true,
      loginNotificationsEnabled: true,
      trustedDevicesEnabled: true,
      impossibleTravelEnabled: true,
      ipReputationProtectionEnabled: true,
      botProtectionEnabled: true,
      adaptiveMfaEnabled: true,
      adaptiveMfaRiskThreshold: true,
      requireHardwareSecurityKey: true,
      webauthnResidentKeyPolicy: true,
      webauthnUserVerificationPolicy: true,
    },
  });
}

export async function assertIpAllowed(
  environmentId: string,
  ipAddress?: string,
) {
  if (!ipAddress) return;
  const policy = await getSecurityPolicy(environmentId);
  if (!policy.ipReputationProtectionEnabled) return;

  const now = new Date();
  const blocked = await prisma.authBlockedIp.findFirst({
    where: {
      environmentId,
      ipAddress,
      OR: [{ blockedUntil: null }, { blockedUntil: { gt: now } }],
    },
  });
  if (blocked) {
    throw new AdvancedSecurityError(
      "Sign-in from this IP address is blocked.",
      "IP_BLOCKED",
    );
  }
}

export async function blockIp(input: {
  environmentId: string;
  ipAddress: string;
  reason: string;
  durationMinutes?: number;
}) {
  const ipAddress = input.ipAddress.trim();
  if (!ipAddress || ipAddress.length > 45 || input.reason.trim().length > 500) {
    throw new AdvancedSecurityError("A valid IP block is required.", "INVALID_INPUT");
  }
  const blockedUntil =
    input.durationMinutes === undefined
      ? null
      : new Date(Date.now() + input.durationMinutes * 60_000);

  return prisma.authBlockedIp.upsert({
    where: {
      environmentId_ipAddress: {
        environmentId: input.environmentId,
        ipAddress,
      },
    },
    create: {
      environmentId: input.environmentId,
      ipAddress,
      reason: input.reason.trim(),
      blockedUntil,
    },
    update: {
      reason: input.reason.trim(),
      blockedUntil,
    },
  });
}

export async function unblockIp(environmentId: string, ipAddress: string) {
  await prisma.authBlockedIp.deleteMany({
    where: { environmentId, ipAddress: ipAddress.trim() },
  });
}

export async function checkPasswordBreach(
  password: string,
): Promise<boolean> {
  const sha1 = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);

  try {
    const response = await fetch(
      `https://api.pwnedpasswords.com/range/${prefix}`,
      {
        headers: { "Add-Padding": "true", "User-Agent": "Knock" },
        signal: AbortSignal.timeout(4_000),
      },
    );
    if (!response.ok) return false;
    const lines = (await response.text()).split("\n");
    return lines.some((line) => line.split(":")[0]?.trim() === suffix);
  } catch {
    return false;
  }
}

export async function evaluateLoginRisk(input: {
  environmentId: string;
  userId?: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  const policy = await getSecurityPolicy(input.environmentId);
  let riskScore = 0;
  let impossibleTravel = false;

  if (input.ipAddress) {
    const recent = await prisma.authLoginEvent.findFirst({
      where: {
        environmentId: input.environmentId,
        userId: input.userId,
        ipAddress: { not: null },
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
      orderBy: { createdAt: "desc" },
      select: { ipAddress: true, userAgent: true },
    });
    if (recent?.ipAddress && recent.ipAddress !== input.ipAddress) {
      riskScore += policy.suspiciousLoginProtectionEnabled ? 30 : 10;
      impossibleTravel = policy.impossibleTravelEnabled;
    }
  }

  if (input.userAgent) {
    const normalized = input.userAgent.toLowerCase();
    if (
      normalized.includes("bot") ||
      normalized.includes("crawler") ||
      normalized.includes("headless")
    ) riskScore += 35;
  }

  if (!input.ipAddress) riskScore += 15;
  const trusted = input.userId
    ? await isTrustedDevice(
        input.environmentId,
        input.userId,
        input.ipAddress,
        input.userAgent,
      )
    : false;
  if (trusted) riskScore = Math.max(0, riskScore - 20);

  const suspicious =
    policy.suspiciousLoginProtectionEnabled &&
    riskScore >= policy.adaptiveMfaRiskThreshold;

  return {
    policy,
    riskScore,
    suspicious,
    impossibleTravel,
    trusted,
  };
}

export function getDeviceFingerprint(
  ipAddress?: string,
  userAgent?: string,
) {
  return createHash("sha256")
    .update(`${ipAddress ?? "unknown"}:${userAgent ?? "unknown"}`)
    .digest("hex");
}

export async function isTrustedDevice(
  environmentId: string,
  userId: string,
  ipAddress?: string,
  userAgent?: string,
) {
  const policy = await getSecurityPolicy(environmentId);
  if (!policy.trustedDevicesEnabled) return false;
  const fingerprintHash = getDeviceFingerprint(ipAddress, userAgent);
  const device = await prisma.authTrustedDevice.findUnique({
    where: {
      environmentId_userId_fingerprintHash: {
        environmentId,
        userId,
        fingerprintHash,
      },
    },
  });
  return Boolean(device && !device.revokedAt);
}

export async function trustDevice(input: {
  environmentId: string;
  userId: string;
  ipAddress?: string;
  userAgent?: string;
  name?: string;
}) {
  const fingerprintHash = getDeviceFingerprint(input.ipAddress, input.userAgent);
  return prisma.authTrustedDevice.upsert({
    where: {
      environmentId_userId_fingerprintHash: {
        environmentId: input.environmentId,
        userId: input.userId,
        fingerprintHash,
      },
    },
    create: {
      environmentId: input.environmentId,
      userId: input.userId,
      fingerprintHash,
      name: input.name?.trim().slice(0, 100) || "Trusted device",
    },
    update: {
      lastUsedAt: new Date(),
      revokedAt: null,
    },
  });
}

export async function revokeTrustedDevice(
  environmentId: string,
  userId: string,
  deviceId: string,
) {
  await prisma.authTrustedDevice.updateMany({
    where: { id: deviceId, environmentId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function recordLoginEvent(input: {
  environmentId: string;
  userId?: string;
  ipAddress?: string;
  userAgent?: string;
  outcome: "SUCCESS" | "FAILURE" | "MFA_REQUIRED";
  riskScore: number;
  suspicious: boolean;
  impossibleTravel: boolean;
  trustedDevice: boolean;
}) {
  await prisma.authLoginEvent.create({ data: input });
}
