-- AlterTable
ALTER TABLE "AuthSession" ADD COLUMN     "activeOrganizationId" TEXT;

-- CreateIndex
CREATE INDEX "AuthSession_activeOrganizationId_idx" ON "AuthSession"("activeOrganizationId");

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_activeOrganizationId_fkey" FOREIGN KEY ("activeOrganizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
