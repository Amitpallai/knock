-- CreateTable
CREATE TABLE "PlatformSetup" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "initializedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformSetup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformSetup_ownerUserId_key" ON "PlatformSetup"("ownerUserId");

-- AddForeignKey
ALTER TABLE "PlatformSetup" ADD CONSTRAINT "PlatformSetup_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "PlatformUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
