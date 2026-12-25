-- Gợi ý tài liệu từ webhook readinglist.updated của UniLib: mã học phần trên khóa, bảng khử trùng sự kiện, bảng gợi ý
ALTER TABLE "Course" ADD COLUMN "libraryCourseCode" TEXT;
CREATE INDEX "Course_libraryCourseCode_idx" ON "Course"("libraryCourseCode");

CREATE TABLE "LibraryWebhookEvent" (
  "id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "receivedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "LibraryWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ReadingListSuggestion" (
  "id" UUID NOT NULL,
  "courseCode" TEXT NOT NULL,
  "instanceIds" TEXT[],
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "eventId" TEXT NOT NULL,
  "eventTime" TIMESTAMPTZ NOT NULL,
  "receivedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "ReadingListSuggestion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReadingListSuggestion_courseCode_key" ON "ReadingListSuggestion"("courseCode");
