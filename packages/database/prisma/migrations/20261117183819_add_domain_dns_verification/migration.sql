-- AlterTable
ALTER TABLE "Domain" ADD COLUMN     "verificationExpiresAt" TIMESTAMPTZ(6),
ADD COLUMN     "verificationRequestedAt" TIMESTAMPTZ(6),
ADD COLUMN     "verificationTokenHash" TEXT;
