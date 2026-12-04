-- Reconcile billing schema fields missing from the original migration.

-- Billing refund enums already exist in schema.prisma.
CREATE TYPE "BillingRefundStatus" AS ENUM (
    'PENDING',
    'PROCESSED',
    'FAILED'
);

CREATE TYPE "BillingRefundRequestState" AS ENUM (
    'RESERVED',
    'SUBMITTING',
    'UNKNOWN',
    'ACCEPTED',
    'FAILED'
);

-- Restore the subscription event timestamp field.
ALTER TABLE "BillingSubscription"
ADD COLUMN "lastProviderEventAt" TIMESTAMPTZ(6);

-- Add webhook retry and dead-letter tracking.
ALTER TABLE "BillingWebhookEvent"
ADD COLUMN "lastAttemptAt" TIMESTAMPTZ(6),
ADD COLUMN "nextAttemptAt" TIMESTAMPTZ(6),
ADD COLUMN "deadLetteredAt" TIMESTAMPTZ(6);

-- Create the missing refund table.
CREATE TABLE "BillingRefund" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "razorpayRefundId" TEXT,
    "clientIdempotencyKey" TEXT,
    "providerIdempotencyKey" TEXT,
    "requestFingerprint" TEXT,
    "requestState" "BillingRefundRequestState" NOT NULL DEFAULT 'ACCEPTED',
    "amountPaise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "BillingRefundStatus" NOT NULL DEFAULT 'PENDING',
    "providerCreatedAt" TIMESTAMPTZ(6),
    "processedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "BillingRefund_pkey" PRIMARY KEY ("id")
);

-- Refund indexes and idempotency constraints.
CREATE UNIQUE INDEX "BillingRefund_razorpayRefundId_key"
ON "BillingRefund"("razorpayRefundId");

CREATE UNIQUE INDEX "BillingRefund_providerIdempotencyKey_key"
ON "BillingRefund"("providerIdempotencyKey");

CREATE UNIQUE INDEX "BillingRefund_workspaceId_clientIdempotencyKey_key"
ON "BillingRefund"("workspaceId", "clientIdempotencyKey");

CREATE INDEX "BillingRefund_workspaceId_createdAt_idx"
ON "BillingRefund"("workspaceId", "createdAt");

CREATE INDEX "BillingRefund_paymentId_createdAt_idx"
ON "BillingRefund"("paymentId", "createdAt");

CREATE INDEX "BillingRefund_status_createdAt_idx"
ON "BillingRefund"("status", "createdAt");

-- Webhook retry scheduling index.
CREATE INDEX "BillingWebhookEvent_processedAt_deadLetteredAt_nextAttemptAt_receivedAt_idx"
ON "BillingWebhookEvent"(
    "processedAt",
    "deadLetteredAt",
    "nextAttemptAt",
    "receivedAt"
);

-- Refund relations.
ALTER TABLE "BillingRefund"
ADD CONSTRAINT "BillingRefund_workspaceId_fkey"
FOREIGN KEY ("workspaceId")
REFERENCES "Workspace"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BillingRefund"
ADD CONSTRAINT "BillingRefund_paymentId_fkey"
FOREIGN KEY ("paymentId")
REFERENCES "BillingPayment"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
