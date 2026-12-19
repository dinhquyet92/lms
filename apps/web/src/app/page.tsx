'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { CourseCard, Loading } from '@/components/ui';

export default function Catalog() {
  const [courses, setCourses] = useState<any[] | null>(null);
  useEffect(() => { api('/courses').then(setCourses); }, []);
  return (
    <>
      <section className="hero">
        <h1>Khóa học cho người đi làm</h1>
        <p>Học thử miễn phí, mua lẻ qua VNPay hoặc chuyển khoản. Doanh nghiệp đăng ký theo dự án cho cả nhóm, nhận mã kích hoạt hoặc gửi danh sách nhân viên.</p>
        <div className="row" style={{ marginTop: 14 }}>
          <Link href="/activate" className="btn gray">Tôi có mã kích hoạt</Link>
        </div>
      </section>
      <div className="spread" style={{ marginBottom: 14 }}>
        <h2 style={{ margin: 0 }}>Tất cả khóa học</h2>
        <span className="muted small">Khóa riêng tư của doanh nghiệp không hiện ở đây</span>
      </div>
      {!courses ? <Loading /> : <div className="grid g3">{courses.map((c) => <CourseCard key={c.id} c={c} />)}</div>}
    </>
  );
}
