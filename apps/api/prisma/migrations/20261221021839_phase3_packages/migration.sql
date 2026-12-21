-- CreateEnum
CREATE TYPE "PackageStandard" AS ENUM ('SCORM12', 'SCORM2004', 'CMI5');

-- AlterEnum
ALTER TYPE "LessonKind" ADD VALUE 'PACKAGE';

-- AlterTable
ALTER TABLE "Lesson" ADD COLUMN     "packageGraded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "packageId" UUID,
ADD COLUMN     "packagePassPercent" INTEGER NOT NULL DEFAULT 80;

-- CreateTable
CREATE TABLE "ContentPackage" (
    "id" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "standard" "PackageStandard" NOT NULL,
    "title" TEXT NOT NULL,
    "launch" TEXT NOT NULL,
    "auId" TEXT,
    "moveOn" TEXT,
    "masteryScore" DOUBLE PRECISION,
    "filename" TEXT NOT NULL,
    "fileCount" INTEGER NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentPackage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackageAttempt" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "lessonId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "versionId" UUID,
    "registration" UUID NOT NULL,
    "cmi" JSONB NOT NULL DEFAULT '{}',
    "completion" TEXT,
    "success" TEXT,
    "scorePercent" INTEGER,
    "totalSec" INTEGER NOT NULL DEFAULT 0,
    "sessions" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "PackageAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContentPackage_courseId_idx" ON "ContentPackage"("courseId");

-- CreateIndex
CREATE INDEX "PackageAttempt_courseId_idx" ON "PackageAttempt"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "PackageAttempt_userId_lessonId_key" ON "PackageAttempt"("userId", "lessonId");
