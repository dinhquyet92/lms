-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailVerifiedAt" TIMESTAMPTZ,
ADD COLUMN     "emailVerifyTokenHash" TEXT,
ADD COLUMN     "totpEnabledAt" TIMESTAMPTZ,
ADD COLUMN     "totpLastStep" INTEGER,
ADD COLUMN     "totpSecret" BYTEA;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "mfaAt" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "LtiPlatform" ADD COLUMN     "allowedCourseIds" UUID[] DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "LtiGrade" ADD COLUMN     "failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "retryAt" TIMESTAMPTZ;

-- CreateIndex
CREATE UNIQUE INDEX "User_emailVerifyTokenHash_key" ON "User"("emailVerifyTokenHash");


-- Tài khoản có từ trước khi có bước xác minh email được coi là đã xác minh (không bắt người đang học làm lại).
UPDATE "User" SET "emailVerifiedAt" = "createdAt" WHERE "passwordHash" IS NOT NULL OR "deletedAt" IS NOT NULL;
