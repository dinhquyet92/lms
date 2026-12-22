import Link from 'next/link';
import { ArrowRight, Building2, ChartNoAxesColumn, FileSpreadsheet, KeyRound, ReceiptText } from 'lucide-react';
import { CourseCard, type CourseSummary } from '@/components/CourseCard';
import { HeroArt } from '@/components/HeroArt';
import { BundleCard, type BundleSummary } from '@/components/BundleCard';
import { publicApi } from '@/lib/server';

// Dựng mỗi lần (không dựng lúc build vì lúc build không có API), dữ liệu danh mục lưu đệm 60 giây
export const dynamic = 'force-dynamic';
const pub = <T,>(p: string) => publicApi<T>(p, { revalidate: 60, tags: ['catalog'] });

export default async function Home() {
  const [popular, newest, free, facets, bundles] = await Promise.all([
    pub<CourseSummary[]>('/courses?sort=popular'),
    pub<CourseSummary[]>('/courses?sort=newest'),
    pub<CourseSummary[]>('/courses?price=free'),
    pub<{ categories: { name: string; n: number }[] }>('/courses-facets'),
    pub<BundleSummary[]>('/bundles'),
  ]);
  const learners = popular.reduce((s, c) => s + c.learners, 0);
  return (
    <>
      <section className="home-hero">
        <div className="container in">
          <div>
            <h1>Học kỹ năng mới theo nhịp làm việc của bạn</h1>
            <p className="lead">Video ngắn, bài đọc và bài kiểm tra do người làm nghề soạn. Học thử miễn phí, học trên mọi thiết bị, nhận chứng chỉ có thể xác minh khi hoàn thành.</p>
            <div className="row">
              <Link href="/search" className="btn btn-lg">Khám phá khóa học</Link>
              <Link href="/search?price=free" className="btn btn-lg btn-ghost">Học thử miễn phí</Link>
            </div>
            <div className="hero-stats">
              <div><b>{popular.length}</b><span>khóa học đang mở</span></div>
              <div><b>{learners}</b><span>lượt ghi danh</span></div>
              <div><b>{facets.categories.length}</b><span>lĩnh vực</span></div>
            </div>
          </div>
          <HeroArt />
        </div>
      </section>

      <section className="section"><div className="container">
        <div className="section-head"><div><h2>Bạn muốn học gì?</h2></div></div>
        <div className="chips">
          {facets.categories.map((c) => <Link key={c.name} href={`/search?category=${encodeURIComponent(c.name)}`} className="chip">{c.name} <span className="muted">{c.n}</span></Link>)}
        </div>
      </div></section>

      <section className="container" style={{ paddingBottom: 48 }}>
        <div className="section-head"><div><h2>Được học nhiều nhất</h2><p>Khóa có nhiều người ghi danh nhất</p></div><Link href="/search?sort=popular" className="btn btn-text">Xem tất cả <ArrowRight size={16} /></Link></div>
        <div className="course-grid">{popular.slice(0, 4).map((c) => <CourseCard key={c.slug} c={c} />)}</div>
      </section>

      {bundles.length > 0 && (
        <section className="container" style={{ paddingBottom: 48 }}>
          <div className="section-head"><div><h2>Combo tiết kiệm</h2><p>Mua nhiều khóa cùng lúc với giá thấp hơn mua lẻ</p></div></div>
          <div className="bundle-grid">{bundles.map((b) => <BundleCard key={b.slug} b={b} />)}</div>
        </section>
      )}

      <section className="container" style={{ paddingBottom: 48 }}>
        <div className="section-head"><div><h2>Bắt đầu miễn phí</h2><p>Không cần thanh toán, đăng ký là học</p></div></div>
        <div className="course-grid">{free.map((c) => <CourseCard key={c.slug} c={c} />)}</div>
      </section>

      <section className="container" style={{ paddingBottom: 56 }}>
        <div className="section-head"><div><h2>Mới cập nhật</h2></div><Link href="/search?sort=newest" className="btn btn-text">Xem tất cả <ArrowRight size={16} /></Link></div>
        <div className="course-grid">{newest.slice(0, 4).map((c) => <CourseCard key={c.slug} c={c} />)}</div>
      </section>

      <section className="biz-band">
        <div className="container in">
          <div>
            <span className="tag tag-dark" style={{ background: '#3a3c40' }}><Building2 size={14} /> Cho doanh nghiệp</span>
            <h2 style={{ marginTop: 14 }}>Đào tạo cả đội ngũ, thanh toán một lần theo hợp đồng</h2>
            <p>Đơn vị mua theo số suất và thời hạn. Thêm nhân viên bằng file Excel, lời mời qua email hoặc mã kích hoạt, theo dõi tiến độ từng người.</p>
            <Link href="/business" className="btn btn-lg" style={{ background: '#fff', color: '#1c1d1f' }}>Tìm hiểu gói doanh nghiệp</Link>
          </div>
          <ul className="biz-list">
            <li><FileSpreadsheet size={20} /> Nhập danh sách nhân viên từ Excel, tài khoản tạo sẵn</li>
            <li><KeyRound size={20} /> Mã kích hoạt để đơn vị tự phát cho nhân viên</li>
            <li><ChartNoAxesColumn size={20} /> Báo cáo tiến độ và tỉ lệ hoàn thành, xuất Excel</li>
            <li><ReceiptText size={20} /> Thanh toán theo hợp đồng, không thu tiền từng tài khoản</li>
          </ul>
        </div>
      </section>
    </>
  );
}
