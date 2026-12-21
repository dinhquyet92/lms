import type { VContent } from '../catalog/version.js';

/**
 * Điều kiện mở bài (theo phiên bản đang học):
 * - chương mở từ ngày cố định (lớp theo đợt) hoặc sau N ngày kể từ khi ghi danh (nhỏ giọt);
 * - học tuần tự: bài chỉ mở khi đã hoàn thành mọi bài trước nó;
 * - bài tiên quyết: phải hoàn thành các bài được chọn.
 * Bài học thử luôn mở.
 */
export interface LockInfo { locked: boolean; reason?: string; unlockAt?: string }

const fmt = (d: Date) => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

export function lockMap(content: VContent, done: Set<string>, enrolledAt: Date | null, now = new Date()) {
  const out = new Map<string, LockInfo>();
  const titles = new Map<string, string>();
  for (const s of content.sections) for (const l of s.lessons) titles.set(l.id, l.title);
  const seq = !!content.settings?.sequential;
  let allPrevDone = true;
  for (const s of content.sections) {
    let openAt: Date | null = s.unlockAt ? new Date(s.unlockAt) : null;
    if (s.unlockAfterDays && enrolledAt) {
      const d = new Date(enrolledAt.getTime() + s.unlockAfterDays * 86400_000);
      if (!openAt || d > openAt) openAt = d;
    }
    for (const l of s.lessons) {
      let info: LockInfo = { locked: false };
      if (!l.isPreview) {
        const missing = (l.prerequisiteIds ?? []).filter((id) => titles.has(id) && !done.has(id));
        if (openAt && openAt > now) info = { locked: true, reason: `Chương này mở lúc ${fmt(openAt)}`, unlockAt: openAt.toISOString() };
        else if (seq && !allPrevDone) info = { locked: true, reason: 'Hoàn thành các bài trước để mở bài này' };
        else if (missing.length) info = { locked: true, reason: `Cần hoàn thành trước: ${missing.map((id) => `"${titles.get(id)}"`).join(', ')}` };
      }
      out.set(l.id, info);
      if (!done.has(l.id)) allPrevDone = false;
    }
  }
  return out;
}
