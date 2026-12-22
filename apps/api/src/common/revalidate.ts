/**
 * Trang công khai của web (trang khóa học, combo, trang chủ) được dựng sẵn và làm mới định kỳ (ISR).
 * Khi khóa hay combo đổi, API báo web làm mới ngay các trang liên quan thay vì chờ hết hạn.
 * Không cấu hình WEB_REVALIDATE_URL thì trang tự làm mới sau thời hạn (5 phút).
 */
export function revalidateWeb(tags: string[]) {
  const url = process.env.WEB_REVALIDATE_URL;
  const secret = process.env.REVALIDATE_SECRET;
  if (!url || !secret || !tags.length) return;
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-revalidate-secret': secret }, body: JSON.stringify({ tags }), signal: AbortSignal.timeout(3000) })
    .catch(() => { /* web tạm không trả lời: trang tự làm mới khi hết hạn */ });
}
