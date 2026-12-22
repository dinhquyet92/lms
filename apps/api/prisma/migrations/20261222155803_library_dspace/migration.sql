-- CreateTable
CREATE TABLE "LibraryRef" (
    "id" UUID NOT NULL,
    "lessonId" UUID NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'rest',
    "itemId" TEXT NOT NULL,
    "handle" TEXT,
    "title" TEXT NOT NULL,
    "authors" TEXT[],
    "year" TEXT,
    "itemType" TEXT,
    "publisher" TEXT,
    "abstract" TEXT NOT NULL DEFAULT '',
    "subjects" TEXT[],
    "language" TEXT,
    "access" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "files" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT NOT NULL DEFAULT '',
    "required" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,
    "missing" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,
    "deletedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryRef_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryRecord" (
    "identifier" TEXT NOT NULL,
    "handle" TEXT,
    "title" TEXT NOT NULL,
    "authors" TEXT[],
    "year" TEXT,
    "itemType" TEXT,
    "publisher" TEXT,
    "abstract" TEXT NOT NULL DEFAULT '',
    "subjects" TEXT[],
    "language" TEXT,
    "formats" TEXT[],
    "itemUrl" TEXT,
    "datestamp" TIMESTAMPTZ NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "LibraryRecord_pkey" PRIMARY KEY ("identifier")
);

-- CreateTable
CREATE TABLE "LibrarySync" (
    "id" TEXT NOT NULL,
    "lastFrom" TIMESTAMPTZ,
    "lastRunAt" TIMESTAMPTZ,
    "lastOkAt" TIMESTAMPTZ,
    "lastError" TEXT,
    "records" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "LibrarySync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LibraryRef_lessonId_idx" ON "LibraryRef"("lessonId");

-- CreateIndex
CREATE INDEX "LibraryRef_checkedAt_idx" ON "LibraryRef"("checkedAt");

-- CreateIndex
CREATE INDEX "LibraryRecord_datestamp_idx" ON "LibraryRecord"("datestamp");

-- AddForeignKey
ALTER TABLE "LibraryRef" ADD CONSTRAINT "LibraryRef_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "Lesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tìm bản ghi thu thập qua OAI-PMH khi gõ không dấu (giống tìm khóa học).
-- array_to_string không IMMUTABLE nên bọc lại (mảng text, không phụ thuộc cấu hình phiên) để dùng trong chỉ mục.
CREATE OR REPLACE FUNCTION f_library_text(t text, a text[], s text[]) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.f_unaccent(lower(t || ' ' || array_to_string(a, ' ') || ' ' || array_to_string(s, ' '))) $$;
CREATE INDEX "LibraryRecord_search_idx" ON "LibraryRecord" USING gin (f_library_text(title, authors, subjects) gin_trgm_ops);
