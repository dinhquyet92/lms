-- AlterTable
ALTER TABLE "Certificate" ADD COLUMN     "revokeReason" TEXT,
ADD COLUMN     "revokedAt" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "amountOffVnd" BIGINT,
ADD COLUMN     "courseIds" UUID[],
ADD COLUMN     "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" UUID,
ADD COLUMN     "minOrderVnd" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "note" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "startsAt" TIMESTAMPTZ,
ADD COLUMN     "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "percentOff" SET DEFAULT 0;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "bundleId" UUID,
ADD COLUMN     "retryOfCode" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "discountVnd" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "listPriceVnd" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "netVnd" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ToolKey" ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'shared',
ADD COLUMN     "retiredAt" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "Bundle" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "priceVnd" BIGINT NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Bundle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BundleCourse" (
    "bundleId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BundleCourse_pkey" PRIMARY KEY ("bundleId","courseId")
);

-- CreateTable
CREATE TABLE "CartItem" (
    "userId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "addedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CartItem_pkey" PRIMARY KEY ("userId","courseId")
);

-- CreateTable
CREATE TABLE "BankTransaction" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "providerTxnId" TEXT NOT NULL,
    "accountNo" TEXT NOT NULL,
    "amountVnd" BIGINT NOT NULL,
    "content" TEXT NOT NULL,
    "bankRef" TEXT,
    "txnAt" TIMESTAMPTZ NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "orderId" UUID,
    "raw" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Bundle_slug_key" ON "Bundle"("slug");

-- CreateIndex
CREATE INDEX "BankTransaction_status_createdAt_idx" ON "BankTransaction"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BankTransaction_provider_providerTxnId_key" ON "BankTransaction"("provider", "providerTxnId");

-- AddForeignKey
ALTER TABLE "BundleCourse" ADD CONSTRAINT "BundleCourse_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "Bundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ───── Dữ liệu cũ ─────
UPDATE "Coupon" SET "courseIds" = '{}' WHERE "courseIds" IS NULL;
-- Đơn cũ chỉ có một dòng: tiền thu của dòng bằng tổng đơn
UPDATE "OrderItem" i SET "listPriceVnd" = i."priceVnd", "discountVnd" = o."discountVnd", "netVnd" = o."totalVnd"
  FROM "Order" o WHERE o.id = i."orderId";
-- Khóa dùng chung của bản cũ vẫn công bố trong JWKS của LTI và huy hiệu để kiểm tra chữ ký cũ, không dùng ký mới
UPDATE "ToolKey" SET "retiredAt" = now() WHERE purpose = 'shared';

-- ───── Nhật ký kiểm toán chỉ ghi thêm ─────
-- Không xóa được; chỉ sửa được trong giao dịch xóa dữ liệu cá nhân (đặt cờ lms.audit_redact) để thay email
CREATE OR REPLACE FUNCTION lms_audit_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('lms.audit_redact', true) = 'on'
     AND NEW.id = OLD.id AND NEW.action = OLD.action AND NEW.entity = OLD.entity
     AND NEW."entityId" = OLD."entityId" AND NEW."createdAt" = OLD."createdAt" THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Nhật ký kiểm toán chỉ được ghi thêm, không sửa hay xóa';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION lms_audit_append_only();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION lms_audit_append_only();

-- Tải video thẳng lên kho S3: trạng thái chờ trình duyệt tải xong
ALTER TYPE "MediaStatus" ADD VALUE IF NOT EXISTS 'PENDING_UPLOAD' BEFORE 'UPLOADED';
