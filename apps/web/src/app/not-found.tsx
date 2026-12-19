import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="auth-wrap"><div className="auth-card card card-pad" style={{ textAlign: 'center' }}>
      <h1 style={{ fontSize: 24 }}>Không tìm thấy trang</h1>
      <p className="muted" style={{ margin: '8px 0 20px' }}>Đường dẫn không đúng, hoặc bạn chưa có quyền xem nội dung này.</p>
      <Link href="/" className="btn">Về trang chủ</Link>
    </div></div>
  );
}
