-- AlterTable
ALTER TABLE "LearningEvent" ADD COLUMN     "forwardedAt" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "XapiStatement" (
    "id" UUID NOT NULL,
    "statement" JSONB NOT NULL,
    "verbId" TEXT NOT NULL,
    "activityId" TEXT,
    "agentKey" TEXT NOT NULL,
    "registration" UUID,
    "userId" UUID,
    "clientId" UUID,
    "voided" BOOLEAN NOT NULL DEFAULT false,
    "stored" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "forwardedAt" TIMESTAMPTZ,

    CONSTRAINT "XapiStatement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "XapiDocument" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "activityId" TEXT NOT NULL DEFAULT '',
    "agentKey" TEXT NOT NULL,
    "registration" TEXT NOT NULL DEFAULT '',
    "docId" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "body" BYTEA NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "XapiDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LrsClient" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "canRead" BOOLEAN NOT NULL DEFAULT false,
    "canWrite" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ,
    "revokedAt" TIMESTAMPTZ,

    CONSTRAINT "LrsClient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "XapiStatement_activityId_stored_idx" ON "XapiStatement"("activityId", "stored");

-- CreateIndex
CREATE INDEX "XapiStatement_registration_stored_idx" ON "XapiStatement"("registration", "stored");

-- CreateIndex
CREATE INDEX "XapiStatement_agentKey_stored_idx" ON "XapiStatement"("agentKey", "stored");

-- CreateIndex
CREATE INDEX "XapiStatement_stored_idx" ON "XapiStatement"("stored");

-- CreateIndex
CREATE UNIQUE INDEX "XapiDocument_kind_activityId_agentKey_registration_docId_key" ON "XapiDocument"("kind", "activityId", "agentKey", "registration", "docId");

-- CreateIndex
CREATE UNIQUE INDEX "LrsClient_key_key" ON "LrsClient"("key");

-- CreateIndex
CREATE INDEX "LearningEvent_forwardedAt_createdAt_idx" ON "LearningEvent"("forwardedAt", "createdAt");
