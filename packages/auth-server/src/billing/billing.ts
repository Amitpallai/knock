import { prisma, Prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";

export type BillingErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "CONFLICT"
  | "PROVIDER_ERROR";

export class BillingError extends Error {
  constructor(
    message: string,
    public readonly code: BillingErrorCode,
  ) {
    super(message);
    this.name = "BillingError";
  }
}

function normalizeId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new BillingError(`A valid ${label} is required.`, "INVALID_INPUT");
  }

  return value.trim();
}

export async function listBillingPlans() {
  return prisma.billingPlan.findMany({
    where: { isActive: true },
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      amountPaise: true,
      currency: true,
      interval: true,
      intervalCount: true,
      totalBillingCycles: true,
      features: true,
      limits: true,
    },
    orderBy: [
      { amountPaise: "asc" },
      { createdAt: "asc" },
    ],
  });
}

export async function getWorkspaceBillingOverview(input: {
  userId: string;
  workspaceId: string;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const workspaceId = normalizeId(input.workspaceId, "workspace ID");

  const workspace = await prisma.workspace.findFirst({
    where: {
      id: workspaceId,
      members: {
        some: { userId },
      },
    },
    select: {
      id: true,
      name: true,
      members: {
        where: { userId },
        select: { role: true },
        take: 1,
      },
      billingProfile: {
        select: {
          id: true,
          billingEmail: true,
          legalName: true,
          gstin: true,
          billingCountry: true,
          billingAddress: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      subscriptions: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          status: true,
          quantity: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          nextChargeAt: true,
          cancelAtPeriodEnd: true,
          canceledAt: true,
          createdAt: true,
          plan: {
            select: {
              id: true,
              code: true,
              name: true,
              description: true,
              amountPaise: true,
              currency: true,
              interval: true,
              intervalCount: true,
      totalBillingCycles: true,
              features: true,
              limits: true,
            },
          },
        },
      },
      payments: {
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          amountPaise: true,
          amountRefundedPaise: true,
          currency: true,
          status: true,
          method: true,
          capturedAt: true,
          failureCode: true,
          createdAt: true,
        },
      },
      invoices: {
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          invoiceNumber: true,
          amountPaise: true,
          amountPaidPaise: true,
          currency: true,
          status: true,
          issuedAt: true,
          dueAt: true,
          paidAt: true,
          shortUrl: true,
          pdfUrl: true,
          createdAt: true,
        },
      },
      usageRecords: {
        orderBy: { periodStart: "desc" },
        take: 50,
      },
    },
  });

  if (!workspace) {
    throw new BillingError(
      "Workspace not found or access denied.",
      "NOT_FOUND",
    );
  }

  const role = workspace.members[0]?.role;

  if (!role || !hasWorkspacePermission(role, "billing.manage")) {
    throw new BillingError(
      "Your workspace role cannot access billing management.",
      "FORBIDDEN",
    );
  }

  const { members, ...billingOverview } = workspace;

  return billingOverview;
}

export async function updateWorkspaceBillingProfile(input: {
  userId: string;
  workspaceId: string;
  billingEmail?: string | null;
  legalName?: string | null;
  gstin?: string | null;
  billingCountry?: string;
  billingAddress?: Prisma.InputJsonValue | null;
}) {
  const userId = normalizeId(input.userId, "user ID");
  const workspaceId = normalizeId(input.workspaceId, "workspace ID");

  const workspace = await prisma.workspace.findFirst({
    where: {
      id: workspaceId,
      members: {
        some: { userId },
      },
    },
    select: {
      members: {
        where: { userId },
        select: { role: true },
        take: 1,
      },
    },
  });

  if (!workspace) {
    throw new BillingError(
      "Workspace not found or access denied.",
      "NOT_FOUND",
    );
  }

  const role = workspace.members[0]?.role;

  if (!role || !hasWorkspacePermission(role, "billing.manage")) {
    throw new BillingError(
      "Your workspace role cannot manage billing.",
      "FORBIDDEN",
    );
  }

  const hasUpdates =
    input.billingEmail !== undefined ||
    input.legalName !== undefined ||
    input.gstin !== undefined ||
    input.billingCountry !== undefined ||
    input.billingAddress !== undefined;

  if (!hasUpdates) {
    throw new BillingError(
      "At least one billing profile field must be supplied.",
      "INVALID_INPUT",
    );
  }

  const normalizeOptionalText = (
    value: string | null | undefined,
    label: string,
    maxLength: number,
  ): string | null | undefined => {
    if (value === undefined || value === null) return value;
    if (typeof value !== "string") {
      throw new BillingError(`Invalid ${label}.`, "INVALID_INPUT");
    }

    const normalized = value.trim();

    if (normalized.length > maxLength) {
      throw new BillingError(
        `${label} must be ${maxLength} characters or fewer.`,
        "INVALID_INPUT",
      );
    }

    return normalized || null;
  };

  const billingEmail = normalizeOptionalText(
    input.billingEmail,
    "billing email",
    254,
  );

  if (
    typeof billingEmail === "string" &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(billingEmail)
  ) {
    throw new BillingError("Invalid billing email.", "INVALID_INPUT");
  }

  const legalName = normalizeOptionalText(
    input.legalName,
    "legal name",
    200,
  );

  const gstin = normalizeOptionalText(input.gstin, "GSTIN", 15);

  if (
    typeof gstin === "string" &&
    !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(
      gstin.toUpperCase(),
    )
  ) {
    throw new BillingError("Invalid GSTIN format.", "INVALID_INPUT");
  }

  const billingCountry =
    input.billingCountry === undefined
      ? undefined
      : input.billingCountry.trim().toUpperCase();

  if (
    billingCountry !== undefined &&
    !/^[A-Z]{2}$/.test(billingCountry)
  ) {
    throw new BillingError(
      "Billing country must be a two-letter country code.",
      "INVALID_INPUT",
    );
  }

  if (
    input.billingAddress !== undefined &&
    input.billingAddress !== null
  ) {
    if (
      typeof input.billingAddress !== "object" ||
      Array.isArray(input.billingAddress)
    ) {
      throw new BillingError(
        "Billing address must be a JSON object or null.",
        "INVALID_INPUT",
      );
    }

    try {
      const serialized = JSON.stringify(input.billingAddress);

      if (!serialized || serialized.length > 10_000) {
        throw new Error("Address is too large.");
      }
    } catch {
      throw new BillingError(
        "Billing address must be valid JSON under 10 KB.",
        "INVALID_INPUT",
      );
    }
  }

  const updateData = {
    ...(billingEmail !== undefined && { billingEmail }),
    ...(legalName !== undefined && { legalName }),
    ...(gstin !== undefined && {
      gstin: gstin?.toUpperCase() ?? null,
    }),
    ...(billingCountry !== undefined && { billingCountry }),
    ...(input.billingAddress !== undefined && {
      billingAddress:
        input.billingAddress === null
          ? Prisma.DbNull
          : input.billingAddress,
    }),
  };

  return prisma.billingProfile.upsert({
    where: { workspaceId },
    create: {
      workspaceId,
      ...(billingEmail !== undefined && { billingEmail }),
      ...(legalName !== undefined && { legalName }),
      ...(gstin !== undefined && {
        gstin: gstin?.toUpperCase() ?? null,
      }),
      ...(billingCountry !== undefined && { billingCountry }),
      ...(input.billingAddress !== undefined && {
        billingAddress:
          input.billingAddress === null
            ? Prisma.DbNull
            : input.billingAddress,
      }),
    },
    update: updateData,
    select: {
      id: true,
      workspaceId: true,
      billingEmail: true,
      legalName: true,
      gstin: true,
      billingCountry: true,
      billingAddress: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}
