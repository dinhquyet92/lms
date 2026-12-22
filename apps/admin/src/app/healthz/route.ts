/** Kiểm tra sức khỏe cho Docker: máy chủ Next còn trả lời. Không gọi API, không cần đăng nhập. */
export const dynamic = 'force-dynamic';
export function GET() {
  return Response.json({ status: 'ok' });
}
