import Link from 'next/link';
import { ChartNoAxesColumn, FileSpreadsheet, KeyRound, Mail, ReceiptText, ShieldCheck } from 'lucide-react';

export const metadata = { title: 'Đào tạo cho doanh nghiệp' };

const FEATURES = [
  [FileSpreadsheet, 'Nhập danh sách bằng Excel', 'Tải lên file nhân viên, hệ thống tạo tài khoản và gửi email đặt mật khẩu cho từng người.'],
  [Mail, 'Mời qua email', 'Gửi lời mời theo địa chỉ, suất chỉ bị trừ khi người được mời nhận lời.'],
  [KeyRound, 'Mã kích hoạt', 'Sinh hàng loạt mã dùng một lần để đơn vị tự phát cho nhân viên.'],
  [ChartNoAxesColumn, 'Báo cáo tiến độ', 'Xem ai đã học, học đến đâu, hoàn thành bao nhiêu phần trăm. Xuất Excel.'],
  [ReceiptText, 'Thanh toán theo hợp đồng', 'Trả một lần cho cả nhóm theo hợp đồng, không thu tiền từng tài khoản.'],
  [ShieldCheck, 'Khóa riêng cho đơn vị', 'Đưa quy trình nội bộ thành khóa học riêng, chỉ nhân viên được cấp mới thấy.'],
] as const;

export default function Business() {
  return (
    <>
      <section className="biz-band">
        <div className="container in">
          <div>
            <h1 style={{ color: '#fff', fontSize: 40, lineHeight: 1.15 }}>Đào tạo đội ngũ của bạn, theo số suất và thời hạn</h1>
            <p>Chọn khóa có sẵn hoặc đưa quy trình nội bộ thành khóa riêng. Đơn vị thanh toán một lần theo hợp đồng, theo dõi tiến độ từng nhân viên.</p>
            <a href="#lien-he" className="btn btn-lg" style={{ background: '#fff', color: '#1c1d1f' }}>Liên hệ tư vấn</a>
          </div>
          <div className="card card-pad" style={{ color: 'var(--ink)' }}>
            <div className="small muted">Ví dụ một dự án</div>
            <h3 style={{ marginTop: 6 }}>Đào tạo nhân viên ABC 2027</h3>
            <dl className="kv" style={{ marginTop: 14 }}><dt>Số suất</dt><dd>50 người</dd><dt>Thời hạn</dt><dd>6 tháng</dd><dt>Khóa học</dt><dd>Quản trị dự án Agile, Quy trình nội bộ ABC</dd><dt>Thanh toán</dt><dd>Theo hợp đồng, một lần</dd></dl>
          </div>
        </div>
      </section>
      <section className="section container">
        <h2>Mọi thứ để quản lý đào tạo trong một chỗ</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 24, marginTop: 24 }}>
          {FEATURES.map(([Icon, t, d]) => (
            <div key={t} className="card card-pad stack"><Icon size={28} color="var(--brand)" /><h3>{t}</h3><p className="sub small">{d}</p></div>
          ))}
        </div>
      </section>
      <section id="lien-he" className="section" style={{ background: 'var(--bg-soft)' }}>
        <div className="container-sm" style={{ textAlign: 'center' }}>
          <h2>Bắt đầu với một dự án thử</h2>
          <p className="sub" style={{ margin: '10px auto 20px', maxWidth: 560 }}>Bản demo chưa có biểu mẫu liên hệ. Khi chạy thật, phần này nối với email bán hàng hoặc CRM của bạn.</p>
          <Link className="btn btn-lg btn-ghost" href="/search">Xem danh mục khóa học</Link>
        </div>
      </section>
    </>
  );
}
