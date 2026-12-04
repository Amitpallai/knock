-- AlterTable
ALTER TABLE "AuthAuthorizationCode" ADD COLUMN     "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[];
