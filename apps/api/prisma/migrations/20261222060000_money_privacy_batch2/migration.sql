-- AlterEnum
ALTER TYPE "InvoiceStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "maxPerUser" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "duplicateOfCode" TEXT,
ADD COLUMN     "transferAmountVnd" BIGINT,
ADD COLUMN     "transferClaimedAt" TIMESTAMPTZ,
ADD COLUMN     "transferClaimedById" UUID,
ADD COLUMN     "transferRef" TEXT,
ADD COLUMN     "vnpCreateDate" TEXT;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "amountBeforeVatVnd" BIGINT,
ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMPTZ,
ADD COLUMN     "discountVnd" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "lines" JSONB,
ADD COLUMN     "vatRate" TEXT NOT NULL DEFAULT 'KCT',
ADD COLUMN     "vatVnd" BIGINT;

-- AlterTable
ALTER TABLE "OutboxEvent" ADD COLUMN     "deadAt" TIMESTAMPTZ,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "processedAt" TIMESTAMPTZ;

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_number_key" ON "Invoice"("number");


-- Số hóa đơn của nhà cung cấp mô phỏng: tăng dần, không trùng giữa các lần khởi động
CREATE SEQUENCE IF NOT EXISTS "InvoiceNumberSeq" START 1;

-- Sự kiện đã phát trước bản này coi như đã xử lý, để việc quét phát lại không chạy lại chúng
UPDATE "OutboxEvent" SET "processedAt" = "publishedAt" WHERE "publishedAt" IS NOT NULL;
