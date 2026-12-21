-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('SUBMITTED', 'GRADED');

-- CreateEnum
CREATE TYPE "AppealStatus" AS ENUM ('OPEN', 'ACCEPTED', 'REJECTED');

-- AlterEnum
ALTER TYPE "LessonKind" ADD VALUE 'ASSIGNMENT';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "QuestionKind" ADD VALUE 'TRUE_FALSE';
ALTER TYPE "QuestionKind" ADD VALUE 'FILL_BLANK';
ALTER TYPE "QuestionKind" ADD VALUE 'MATCHING';
ALTER TYPE "QuestionKind" ADD VALUE 'ORDERING';
ALTER TYPE "QuestionKind" ADD VALUE 'SHORT_ANSWER';

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "feedback" TEXT,
ADD COLUMN     "gradedAt" TIMESTAMPTZ,
ADD COLUMN     "gradedById" UUID,
ADD COLUMN     "itemScores" JSONB,
ADD COLUMN     "needsReview" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "minGradePercent" INTEGER,
ADD COLUMN     "sequential" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Lesson" ADD COLUMN     "gradeWeight" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "prerequisiteIds" UUID[];

-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "courseId" UUID,
ADD COLUMN     "data" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "deletedAt" TIMESTAMPTZ,
ADD COLUMN     "difficulty" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN     "points" DOUBLE PRECISION NOT NULL DEFAULT 1,
ADD COLUMN     "tags" TEXT[],
ADD COLUMN     "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "quizId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Quiz" ADD COLUMN     "drawRules" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "partialCredit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "shuffleOptions" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "shuffleQuestions" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Section" ADD COLUMN     "unlockAfterDays" INTEGER,
ADD COLUMN     "unlockAt" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "Assignment" (
    "lessonId" UUID NOT NULL,
    "maxFiles" INTEGER NOT NULL DEFAULT 3,
    "maxSizeMb" INTEGER NOT NULL DEFAULT 20,
    "allowedExt" TEXT[],
    "allowText" BOOLEAN NOT NULL DEFAULT true,
    "rubric" JSONB NOT NULL DEFAULT '[]',
    "passPercent" INTEGER NOT NULL DEFAULT 50,
    "maxSubmissions" INTEGER NOT NULL DEFAULT 3,

    CONSTRAINT "Assignment_pkey" PRIMARY KEY ("lessonId")
);

-- CreateTable
CREATE TABLE "Submission" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "lessonId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "files" JSONB NOT NULL DEFAULT '[]',
    "text" TEXT NOT NULL DEFAULT '',
    "status" "SubmissionStatus" NOT NULL DEFAULT 'SUBMITTED',
    "rubricScores" JSONB,
    "scorePercent" INTEGER,
    "passed" BOOLEAN,
    "feedback" TEXT,
    "gradedById" UUID,
    "submittedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "gradedAt" TIMESTAMPTZ,

    CONSTRAINT "Submission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GradeAppeal" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "lessonId" UUID NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "AppealStatus" NOT NULL DEFAULT 'OPEN',
    "response" TEXT,
    "oldScore" INTEGER,
    "newScore" INTEGER,
    "resolvedById" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ,

    CONSTRAINT "GradeAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Submission_userId_lessonId_idx" ON "Submission"("userId", "lessonId");

-- CreateIndex
CREATE INDEX "Submission_courseId_status_idx" ON "Submission"("courseId", "status");

-- CreateIndex
CREATE INDEX "GradeAppeal_courseId_status_idx" ON "GradeAppeal"("courseId", "status");

-- CreateIndex
CREATE INDEX "GradeAppeal_itemId_idx" ON "GradeAppeal"("itemId");

-- CreateIndex
CREATE INDEX "Attempt_needsReview_idx" ON "Attempt"("needsReview");

-- CreateIndex
CREATE INDEX "Question_courseId_idx" ON "Question"("courseId");

-- AddForeignKey
ALTER TABLE "Question" ADD CONSTRAINT "Question_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;
