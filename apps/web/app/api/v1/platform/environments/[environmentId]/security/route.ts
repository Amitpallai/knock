import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "database";
import {
  getSecurityPolicy,
  updateSecurityPolicy,
  blockIp,
  unblockIp,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";
import {
  hasValidPlatformOrigin,
  platformJsonError,
  readPlatformJsonBody,
} from "@/lib/platform-api";
import { hasWorkspacePermission } from "@knock/auth-server";

type Context = { params: Promise<{ environmentId: string }> };

const policySchema = z.object({
  passwordBreachProtectionEnabled: z.boolean().optional(),
  bruteForceProtectionEnabled: z.boolean().optional(),
  suspiciousLoginProtectionEnabled: z.boolean().optional(),
  loginNotificationsEnabled: z.boolean().optional(),
  trustedDevicesEnabled: z.boolean().optional(),
  impossibleTravelEnabled: z.boolean().optional(),
  ipReputationProtectionEnabled: z.boolean().optional(),
  botProtectionEnabled: z.boolean().optional(),
  adaptiveMfaEnabled: z.boolean().optional(),
  adaptiveMfaRiskThreshold: z.number().int().min(1).max(100).optional(),
  requireHardwareSecurityKey: z.boolean().optional(),
  webauthnResidentKeyPolicy: z.enum(["discouraged", "preferred", "required"]).optional(),
  webauthnUserVerificationPolicy: z.enum(["discouraged", "preferred", "required"]).optional(),
}).strict();

const blockSchema = z.object({
  ipAddress: z.string().min(1).max(45),
  reason: z.string().trim().min(1).max(500),
  durationMinutes: z.number().int().min(1).max(525600).optional(),
}).strict();

async function canManage(userId: string, environmentId: string) {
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
      application: {
        select: {
          workspace: {
            select: {
              members: {
                where: { userId },
                take: 1,
                select: { role: true },
              },
            },
          },
        },
      },
    },
  });
  const role = environment?.application.workspace.members[0]?.role;
  return Boolean(role && hasWorkspacePermission(role, "security.manage"));
}

export async function GET(
  _request: NextRequest,
  context: Context,
) {
  const user = await getPlatformUser();
  if (!user) return platformJsonError("Authentication required.", 401);
  const { environmentId } = await context.params;
  if (!(await canManage(user.id, environmentId))) {
    return platformJsonError("Your workspace role cannot manage security.", 403);
  }
  try {
    const policy = await getSecurityPolicy(environmentId);
    const blockedIps = await prisma.authBlockedIp.findMany({
      where: { environmentId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        ipAddress: true,
        reason: true,
        blockedUntil: true,
        createdAt: true,
      },
    });
    return NextResponse.json({ policy, blockedIps });
  } catch {
    return platformJsonError("Unable to load security configuration.", 500);
  }
}

export async function PATCH(
  request: NextRequest,
  context: Context,
) {
  if (!hasValidPlatformOrigin(request)) {
    return platformJsonError("Invalid request origin.", 403);
  }
  const user = await getPlatformUser();
  if (!user) return platformJsonError("Authentication required.", 401);
  const { environmentId } = await context.params;
  if (!(await canManage(user.id, environmentId))) {
    return platformJsonError("Your workspace role cannot manage security.", 403);
  }

  const body = await readPlatformJsonBody(request);
  const parsed = policySchema.safeParse(body);
  if (!parsed.success) return platformJsonError("Invalid security policy.", 400);

  try {
    const policy = await updateSecurityPolicy({
      environmentId,
      policy: parsed.data,
    });
    return NextResponse.json({ policy });
  } catch {
    return platformJsonError("Unable to update security configuration.", 500);
  }
}

export async function POST(
  request: NextRequest,
  context: Context,
) {
  if (!hasValidPlatformOrigin(request)) {
    return platformJsonError("Invalid request origin.", 403);
  }
  const user = await getPlatformUser();
  if (!user) return platformJsonError("Authentication required.", 401);
  const { environmentId } = await context.params;
  if (!(await canManage(user.id, environmentId))) {
    return platformJsonError("Your workspace role cannot manage security.", 403);
  }

  const body = await readPlatformJsonBody(request);
  const parsed = blockSchema.safeParse(body);
  if (!parsed.success) return platformJsonError("A valid IP block is required.", 400);

  try {
    await blockIp({ environmentId, ...parsed.data });
    return NextResponse.json({ success: true });
  } catch {
    return platformJsonError("Unable to block this IP address.", 500);
  }
}

export async function DELETE(
  request: NextRequest,
  context: Context,
) {
  if (!hasValidPlatformOrigin(request)) {
    return platformJsonError("Invalid request origin.", 403);
  }
  const user = await getPlatformUser();
  if (!user) return platformJsonError("Authentication required.", 401);
  const { environmentId } = await context.params;
  if (!(await canManage(user.id, environmentId))) {
    return platformJsonError("Your workspace role cannot manage security.", 403);
  }
  const ipAddress = request.nextUrl.searchParams.get("ipAddress");
  if (!ipAddress) return platformJsonError("An IP address is required.", 400);
  await unblockIp(environmentId, ipAddress);
  return NextResponse.json({ success: true });
}
