ALTER TABLE "Application"
ADD COLUMN "applicationType" TEXT NOT NULL DEFAULT 'CONSUMER',
ADD COLUMN "signInMethods" JSONB NOT NULL DEFAULT '["password", "email_otp", "magic_link", "google", "github"]'::jsonb,
ADD COLUMN "organizationsEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "framework" TEXT NOT NULL DEFAULT 'OTHER';
