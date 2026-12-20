-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "ownerId" UUID;

-- AlterTable
ALTER TABLE "Lesson" ADD COLUMN     "deletedAt" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "MediaAsset" ADD COLUMN     "encKey" BYTEA;

-- AlterTable
ALTER TABLE "Section" ADD COLUMN     "deletedAt" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "setupTokenExpiresAt" TIMESTAMPTZ;

-- Liên kết đặt mật khẩu đang chờ: giữ hiệu lực thêm 7 ngày kể từ lúc nâng cấp
UPDATE "User" SET "setupTokenExpiresAt" = now() + interval '7 days' WHERE "setupTokenHash" IS NOT NULL;
