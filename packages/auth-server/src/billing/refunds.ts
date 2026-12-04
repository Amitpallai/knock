import { createHash, randomUUID } from "node:crypto";
import { prisma, Prisma } from "database";
import { hasWorkspacePermission } from "../workspaces/permissions";
import { BillingError } from "./billing";
import { getRazorpayApiCredentials } from "./providers/razorpay-security";

type RefundDependencies = {
  db: typeof prisma;
  fetcher: typeof fetch;
  getCredentials: typeof getRazorpayApiCredentials;
};

const defaults: RefundDependencies = {
  db: prisma,
  fetcher: fetch,
  getCredentials: getRazorpayApiCredentials,
};

function normalizeId(value: string, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new BillingError(`A valid ${label} is required.`, "INVALID_INPUT");
  }
  return value.trim();
}

function fingerprint(input: {
  workspaceId: string;
  paymentId: string;
  amountPaise: number;
  currency: string;
}): string {
  return createHash("sha256")
    .update(JSON.stringify([
      input.workspaceId,
      input.paymentId,
      input.amountPaise,
      input.currency,
    ]))
    .digest("hex");
}

function providerPayload(refundId: string, amountPaise: number): string {
  return JSON.stringify({
    amount: amountPaise,
    notes: { knock_refund_id: refundId },
  });
}

type Reservation = {
  refund: {
    id: string;
    amountPaise: number;
    currency: string;
    requestState:
      | "RESERVED"
      | "SUBMITTING"
      | "UNKNOWN"
      | "ACCEPTED"
      | "FAILED";
    status: "PENDING" | "PROCESSED" | "FAILED";
    razorpayRefundId: string | null;
    providerIdempotencyKey: string | null;
  };
  submit: boolean;
};

async function withPaymentLock<T>(
  db: typeof prisma,
  razorpayPaymentId: string,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`razorpay-payment:${razorpayPaymentId}`}, 0)
      )
    `;

    return operation(tx);
  });
}
export async function createWorkspaceRefund(
  input: {
    userId: string;
    workspaceId: string;
    paymentId: string;
    amountPaise: number;
    idempotencyKey: string;
  },
  dependencies: RefundDependencies = defaults,
) {
  const userId = normalizeId(input.userId, "user ID");
  const workspaceId = normalizeId(input.workspaceId, "workspace ID");
  const paymentId = normalizeId(input.paymentId, "payment ID");
  const idempotencyKey = input.idempotencyKey;

  if (
    typeof idempotencyKey !== "string" ||
    !/^[A-Za-z0-9_-]{10,128}$/.test(idempotencyKey)
  ) {
    throw new BillingError("A valid Idempotency-Key is required.", "INVALID_INPUT");
  }

  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new BillingError("Refund amount must be a positive safe integer.", "INVALID_INPUT");
  }

  const requestFingerprint = fingerprint({
    workspaceId,
    paymentId,
    amountPaise: input.amountPaise,
    currency: "INR",
  });

  const reservation = await dependencies.db.$transaction(
    async (tx: Prisma.TransactionClient): Promise<Reservation> => {

      const workspace = await tx.workspace.findFirst({
        where: {
          id: workspaceId,
          members: { some: { userId } },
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
        throw new BillingError("Workspace not found or access denied.", "NOT_FOUND");
      }

      const role = workspace.members[0]?.role;
      if (!role || !hasWorkspacePermission(role, "billing.manage")) {
        throw new BillingError("Your workspace role cannot manage billing.", "FORBIDDEN");
      }

      let payment = await tx.billingPayment.findFirst({
        where: { id: paymentId, workspaceId },
        select: {
          id: true,
          workspaceId: true,
          razorpayPaymentId: true,
          amountPaise: true,
          amountRefundedPaise: true,
          currency: true,
          status: true,
        },
      });

      if (!payment) {
        throw new BillingError("Payment not found.", "NOT_FOUND");
      }

      if (!payment.razorpayPaymentId) {
        throw new BillingError("Payment provider reference is unavailable.", "CONFLICT");
      }

      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${`razorpay-payment:${payment.razorpayPaymentId}`}, 0)
        )
      `;

      payment = await tx.billingPayment.findFirst({
        where: { id: paymentId, workspaceId },
        select: {
          id: true,
          workspaceId: true,
          razorpayPaymentId: true,
          amountPaise: true,
          amountRefundedPaise: true,
          currency: true,
          status: true,
        },
      });

      if (!payment) {
        throw new BillingError("Payment not found.", "NOT_FOUND");
      }

      const existing = await tx.billingRefund.findUnique({
        where: {
          workspaceId_clientIdempotencyKey: {
            workspaceId,
            clientIdempotencyKey: idempotencyKey,
          },
        },
        select: {
          id: true,
          amountPaise: true,
          currency: true,
          requestFingerprint: true,
          requestState: true,
          status: true,
          razorpayRefundId: true,
          providerIdempotencyKey: true,
          updatedAt: true,
        },
      });

      if (existing) {
        if (existing.requestFingerprint !== requestFingerprint) {
          throw new BillingError(
            "This idempotency key was already used for a different refund request.",
            "CONFLICT",
          );
        }

        const submittingIsFresh =
          existing.requestState === "SUBMITTING" &&
          Date.now() - existing.updatedAt.getTime() < 120_000;

        if (
          existing.requestState === "ACCEPTED" ||
          existing.requestState === "FAILED" ||
          submittingIsFresh
        ) {
          return {
            refund: existing,
            submit: false,
          };
        }

        if (!existing.providerIdempotencyKey) {
          throw new BillingError("Refund reservation is incomplete.", "CONFLICT");
        }

        await tx.billingRefund.update({
          where: { id: existing.id },
          data: { requestState: "SUBMITTING" },
        });

        return {
          refund: { ...existing, requestState: "SUBMITTING" },
          submit: true,
        };
      }

      if (
        payment.status !== "CAPTURED" ||
        !payment.razorpayPaymentId ||
        payment.currency !== "INR" ||
        !Number.isSafeInteger(payment.amountPaise) ||
        payment.amountPaise <= 0
      ) {
        throw new BillingError("Only captured INR payments can be refunded.", "CONFLICT");
      }

      const reservations = await tx.billingRefund.findMany({
        where: {
          paymentId: payment.id,
          requestState: { not: "FAILED" },
        },
        select: { amountPaise: true },
      });

      const alreadyReserved = reservations.reduce(
        (total, item) => total + item.amountPaise,
        0,
      );

      if (
        !Number.isSafeInteger(alreadyReserved) ||
        input.amountPaise > payment.amountPaise - alreadyReserved
      ) {
        throw new BillingError(
          "Refund amount exceeds the remaining refundable balance.",
          "CONFLICT",
        );
      }

      const providerIdempotencyKey = randomUUID();

      const created = await tx.billingRefund.create({
        data: {
          workspaceId,
          paymentId: payment.id,
          clientIdempotencyKey: idempotencyKey,
          providerIdempotencyKey,
          requestFingerprint,
          requestState: "SUBMITTING",
          amountPaise: input.amountPaise,
          currency: payment.currency,
          status: "PENDING",
        },
        select: {
          id: true,
          amountPaise: true,
          currency: true,
          requestState: true,
          status: true,
          razorpayRefundId: true,
          providerIdempotencyKey: true,
        },
      });

      return { refund: created, submit: true };
    },
  );

  const refund = reservation.refund;

  if (!reservation.submit) {
    return {
      refund: {
        id: refund.id,
        amountPaise: refund.amountPaise,
        currency: refund.currency,
        status: refund.status,
        requestState: refund.requestState,
        providerRefundId: refund.razorpayRefundId,
      },
    };
  }

  if (!refund.providerIdempotencyKey) {
    throw new BillingError("Refund reservation is incomplete.", "CONFLICT");
  }

  const payment = await dependencies.db.billingPayment.findFirst({
    where: { id: paymentId, workspaceId },
    select: { razorpayPaymentId: true },
  });

  if (!payment?.razorpayPaymentId) {
    throw new BillingError("Payment provider reference is unavailable.", "CONFLICT");
  }

  const credentials = dependencies.getCredentials();
  const body = providerPayload(refund.id, refund.amountPaise);

  let response: Response;

  try {
    response = await dependencies.fetcher(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(payment.razorpayPaymentId)}/refund`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(
            `${credentials.keyId}:${credentials.keySecret}`,
          ).toString("base64")}`,
          "Content-Type": "application/json",
          "X-Refund-Idempotency": refund.providerIdempotencyKey,
        },
        body,
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    await withPaymentLock(dependencies.db, payment.razorpayPaymentId, (tx) => tx.billingRefund.updateMany({
      where: { id: refund.id, requestState: "SUBMITTING" },
      data: { requestState: "UNKNOWN" },

    }));

    return {
      refund: {
        id: refund.id,
        amountPaise: refund.amountPaise,
        currency: refund.currency,
        status: "PENDING" as const,
        requestState: "UNKNOWN" as const,
        providerRefundId: null,
      },
    };
  }

  let providerResult: unknown = null;
  try {
    providerResult = await response.json();
  } catch {
    // An unreadable response is ambiguous; retry with the same provider key.
  }

  if (
    response.status === 408 ||
    response.status === 409 ||
    response.status === 425 ||
    response.status === 429 ||
    response.status >= 500 ||
    (!response.ok && ![400, 401, 403, 404, 422].includes(response.status)) ||
    !providerResult ||
    typeof providerResult !== "object"
  ) {
    await withPaymentLock(dependencies.db, payment.razorpayPaymentId, (tx) => tx.billingRefund.updateMany({
      where: { id: refund.id, requestState: "SUBMITTING" },
      data: { requestState: "UNKNOWN" },

    }));

    return {
      refund: {
        id: refund.id,
        amountPaise: refund.amountPaise,
        currency: refund.currency,
        status: "PENDING" as const,
        requestState: "UNKNOWN" as const,
        providerRefundId: null,
      },
    };
  }

  const providerRefundId =
    "id" in providerResult &&
    typeof providerResult.id === "string" &&
    providerResult.id.trim().length > 0
      ? providerResult.id.trim()
      : null;

  const providerCreatedAtSeconds =
    "created_at" in providerResult &&
    typeof providerResult.created_at === "number" &&
    Number.isSafeInteger(providerResult.created_at) &&
    providerResult.created_at > 0 &&
    providerResult.created_at <= 8_640_000_000
      ? providerResult.created_at
      : null;

  const providerCreatedAt = providerCreatedAtSeconds
    ? new Date(providerCreatedAtSeconds * 1000)
    : undefined;

  if (response.ok && !providerRefundId) {
    await withPaymentLock(dependencies.db, payment.razorpayPaymentId, (tx) => tx.billingRefund.updateMany({
      where: { id: refund.id, requestState: "SUBMITTING" },
      data: { requestState: "UNKNOWN" },

    }));

    return {
      refund: {
        id: refund.id,
        amountPaise: refund.amountPaise,
        currency: refund.currency,
        status: "PENDING" as const,
        requestState: "UNKNOWN" as const,
        providerRefundId: null,
      },
    };
  }

  if (!response.ok) {
    // Only definite client-side rejections are treated as final failures.
    // Rate limits, conflicts and server errors remain retryable above.
    if ([400, 401, 403, 404, 422].includes(response.status)) {
      await withPaymentLock(dependencies.db, payment.razorpayPaymentId, (tx) => tx.billingRefund.updateMany({
        where: { id: refund.id, requestState: "SUBMITTING" },
        data: { requestState: "FAILED", status: "FAILED" },

      }));
    }

    throw new BillingError(
      "The payment provider rejected the refund request.",
      "PROVIDER_ERROR",
    );
  }

  await withPaymentLock(dependencies.db, payment.razorpayPaymentId, (tx) => tx.billingRefund.updateMany({
    where: { id: refund.id, requestState: { in: ["SUBMITTING", "UNKNOWN", "RESERVED"] } },
    data: {
      razorpayRefundId: providerRefundId,
      requestState: "ACCEPTED",
      ...(providerCreatedAt ? { providerCreatedAt } : {}),
    },

  }));

  const latest = await dependencies.db.billingRefund.findUnique({
    where: { id: refund.id },
    select: {
      id: true,
      amountPaise: true,
      currency: true,
      requestState: true,
      status: true,
      razorpayRefundId: true,
    },
  });

  if (!latest) {
    throw new BillingError("Refund reservation could not be retrieved.", "CONFLICT");
  }

  return {
    refund: {
      id: latest.id,
      amountPaise: latest.amountPaise,
      currency: latest.currency,
      status: latest.status,
      requestState: latest.requestState,
      providerRefundId: latest.razorpayRefundId,
    },
  };
}