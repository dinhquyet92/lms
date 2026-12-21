import { PageHead } from '@/components/PageHead';
import { Reviews } from './Reviews';

export const metadata = { title: 'Chấm bài' };

export default function ReviewsPage() {
  return (
    <div className="page" style={{ maxWidth: 1240 }}>
      <PageHead title="Chấm bài" sub="Bài kiểm tra có câu tự luận, bài tập học viên đã nộp và yêu cầu phúc khảo trong các khóa bạn phụ trách." />
      <Reviews />
    </div>
  );
}
