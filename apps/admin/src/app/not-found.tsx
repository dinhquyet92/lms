import Link from 'next/link';
export default function NotFound() {
  return <div className="login-wrap"><div className="empty"><h4>Không tìm thấy trang</h4><Link href="/">Về trang tổng quan</Link></div></div>;
}
