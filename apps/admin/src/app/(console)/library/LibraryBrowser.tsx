'use client';
import { LibrarySearch } from '../courses/[id]/LessonLibrary';

/** Tra cứu thử: xem tài liệu, tệp và quyền tải; gắn vào bài thì làm trong trang soạn bài. */
export function LibraryBrowser() {
  return (
    <div className="stack">
      <LibrarySearch />
      <div className="hint">Để gắn tài liệu vào bài: mở Khóa học, chọn bài, kéo xuống phần Tài liệu thư viện số.</div>
    </div>
  );
}
