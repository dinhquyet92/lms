/**
 * Dữ liệu mẫu cho bản demo. Chạy lại an toàn: xóa sạch rồi tạo mới.
 * Tài khoản mẫu đều dùng mật khẩu Demo@1234. Video mẫu đi qua đúng đường chuyển mã thật (ffmpeg → HLS AES-128).
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { newId, normalizeCode, sha256 } from '../src/common/ids.js';
import { storage } from '../src/adapters/storage.js';
import { publishCourse } from '../src/modules/catalog/version.js';
import { issueCertificate, issueInvoice, processMedia } from '../src/worker/handlers.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const PASSWORD = 'Demo@1234';
const DAY = 86400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY);
// Mã cố định cho video mẫu để chạy lại seed không phải chuyển mã lại
const MEDIA = ['0193e000-0000-7000-8000-000000000001', '0193e000-0000-7000-8000-000000000002'];

async function sampleMedia(orgId: string) {
  const ids: string[] = [];
  for (const [i, id] of MEDIA.entries()) {
    const hlsReady = await storage().exists(`hls/${id}/master.m3u8`);
    const originalKey = `originals/${id}.mp4`;
    if (!hlsReady && !(await storage().exists(originalKey))) {
      const dir = mkdtempSync(join(tmpdir(), 'lms-seed-'));
      const src = join(dir, 'src.mp4');
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `${i ? 'smptehdbars' : 'testsrc2'}=size=1280x720:rate=25:duration=36`,
        '-f', 'lavfi', '-i', `sine=frequency=${i ? 523 : 440}:duration=36`, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
      await storage().put(originalKey, readFileSync(src), 'video/mp4');
      rmSync(dir, { recursive: true, force: true });
    }
    await prisma.mediaAsset.create({
      data: {
        id, orgId, filename: i ? 'bai-giang-mau-2.mp4' : 'bai-giang-mau-1.mp4', sizeBytes: 2_400_000n, originalKey,
        status: hlsReady ? 'READY' : 'UPLOADED', hlsKey: hlsReady ? `hls/${id}` : null, durationSec: hlsReady ? 36 : 0, renditions: hlsReady ? ['360p', '720p'] : [],
      },
    });
    ids.push(id);
  }
  return ids;
}

type Q = [string, string[], number[], string?];
type L = { t: string; k?: 'VIDEO' | 'TEXT' | 'QUIZ'; m?: number; preview?: boolean; body?: string; quiz?: Q[] };
type C = {
  slug: string; title: string; summary: string; instructor: string; level: string; category: string; color: string;
  mode: 'FREE' | 'PAID' | 'PRIVATE'; price: number; outcomes: string[]; requirements: string[]; sections: [string, L[]][];
};

const text = (t: string, extra = '') =>
  `${t}\n\n${extra || 'Bài đọc mẫu cho bản demo. Trong bản thật, giảng viên soạn nội dung ngay trong trình soạn khóa học của back-office.'}\n\nTrong bài này:\n• Khái niệm chính và ví dụ thực tế\n• Những lỗi hay gặp và cách tránh\n• Bài tập ngắn để tự kiểm tra`;

const COURSES: C[] = [
  {
    slug: 'nhap-mon-an-toan-thong-tin', title: 'Nhập môn an toàn thông tin', category: 'An toàn thông tin', level: 'Cơ bản', color: '#0f766e',
    summary: 'Những thói quen an toàn cần có khi làm việc với email, mật khẩu và dữ liệu khách hàng.', instructor: 'Nguyễn Hoàng Minh',
    mode: 'FREE', price: 0,
    outcomes: ['Nhận ra email lừa đảo và tin nhắn giả mạo', 'Đặt mật khẩu mạnh và bật xác thực hai lớp', 'Xử lý dữ liệu cá nhân đúng Luật 91/2025', 'Biết báo cáo sự cố cho ai và khi nào'],
    requirements: ['Không cần kiến thức kỹ thuật'],
    sections: [
      ['Nhận diện rủi ro', [{ t: 'Vì sao an toàn thông tin là việc của mọi người', k: 'VIDEO', preview: true }, { t: 'Nhận diện email lừa đảo', m: 8, body: text('Nhận diện email lừa đảo', 'Email lừa đảo thường tạo cảm giác gấp gáp, giả danh ngân hàng hoặc sếp, và chứa đường dẫn trỏ tới tên miền gần giống tên thật.') }]],
      ['Thói quen an toàn', [{ t: 'Mật khẩu và xác thực hai lớp', k: 'VIDEO' }, { t: 'Xử lý dữ liệu cá nhân theo luật', m: 10 },
        { t: 'Kiểm tra cuối khóa', k: 'QUIZ', quiz: [
          ['Dấu hiệu nào cho thấy một email có thể là lừa đảo?', ['Gửi từ đồng nghiệp quen', 'Đòi bạn làm gấp và bấm vào đường dẫn lạ', 'Có chữ ký công ty'], [1], 'Kẻ lừa đảo thường tạo áp lực thời gian để bạn không kịp kiểm tra.'],
          ['Những cách nào giúp tài khoản an toàn hơn? (chọn tất cả ý đúng)', ['Bật xác thực hai lớp', 'Dùng một mật khẩu cho mọi trang', 'Dùng trình quản lý mật khẩu'], [0, 2]],
          ['Khi lỡ bấm vào đường dẫn đáng ngờ, bạn nên làm gì trước?', ['Im lặng cho qua', 'Báo ngay cho bộ phận CNTT', 'Xóa email là xong'], [1]],
        ] }]],
    ],
  },
  {
    slug: 'lap-trinh-nestjs-thuc-chien', title: 'Lập trình NestJS thực chiến', category: 'Lập trình', level: 'Trung cấp', color: '#b42318',
    summary: 'Xây API NestJS có kiểm thử, phân quyền, hàng đợi và thanh toán, từ con số không đến chạy thật.', instructor: 'Nguyễn Hoàng Minh',
    mode: 'PAID', price: 990000,
    outcomes: ['Tổ chức ứng dụng NestJS theo module rõ ranh giới', 'Kiểm tra dữ liệu và phân quyền theo vai trò', 'Dùng Prisma với PostgreSQL, viết migration', 'Xử lý việc nền bằng BullMQ và outbox', 'Tích hợp cổng VNPay an toàn'],
    requirements: ['Biết JavaScript hoặc TypeScript cơ bản', 'Đã dùng Git'],
    sections: [
      ['Nền tảng', [{ t: 'Cấu trúc module và dependency injection', k: 'VIDEO', preview: true }, { t: 'Kiểm tra dữ liệu với ValidationPipe', m: 9 }, { t: 'Prisma và PostgreSQL', k: 'VIDEO' }]],
      ['Sản xuất', [{ t: 'Phiên đăng nhập và phân quyền', k: 'VIDEO' }, { t: 'Hàng đợi BullMQ và outbox', k: 'VIDEO' }, { t: 'Tích hợp cổng VNPay', m: 11 },
        { t: 'Bài kiểm tra chương', k: 'QUIZ', quiz: [
          ['IPN của VNPay nên được xử lý thế nào?', ['Tin tham số trên Return URL', 'Kiểm tra chữ ký, số tiền và xử lý lũy đẳng', 'Chỉ cần mã đơn tồn tại'], [1]],
          ['Vì sao dùng transactional outbox?', ['Để sự kiện không mất khi máy chủ tắt giữa chừng', 'Để chạy nhanh hơn', 'Để bỏ được hàng đợi'], [0]],
          ['Những gì nên kiểm tra trong một guard phân quyền? (chọn tất cả ý đúng)', ['Phiên còn hạn', 'Vai trò của người gọi', 'Màu giao diện'], [0, 1]],
        ] }]],
    ],
  },
  {
    slug: 'quan-tri-du-an-agile', title: 'Quản trị dự án Agile', category: 'Quản lý', level: 'Cơ bản', color: '#5b3cc4',
    summary: 'Scrum và Kanban cho đội dự án: lập kế hoạch sprint, ước lượng, họp hằng ngày và cải tiến liên tục.', instructor: 'Trần Thu Hoa',
    mode: 'PAID', price: 1490000,
    outcomes: ['Hiểu khác biệt giữa Agile và cách làm truyền thống', 'Vận hành một sprint Scrum trọn vẹn', 'Dùng bảng Kanban và giới hạn việc dở dang', 'Tổ chức buổi cải tiến có kết quả'],
    requirements: ['Đã từng làm việc trong một dự án'],
    sections: [
      ['Tư duy Agile', [{ t: 'Agile khác gì cách làm truyền thống', k: 'VIDEO', preview: true }, { t: 'Vai trò trong Scrum', m: 8 }]],
      ['Thực hành', [{ t: 'Lập kế hoạch sprint', k: 'VIDEO' }, { t: 'Bảng Kanban và giới hạn việc dở dang', m: 9 }, { t: 'Họp cải tiến hiệu quả', k: 'VIDEO' },
        { t: 'Kiểm tra cuối khóa', k: 'QUIZ', quiz: [
          ['Ai chịu trách nhiệm sắp xếp thứ tự product backlog?', ['Scrum Master', 'Product Owner', 'Cả đội bỏ phiếu'], [1]],
          ['Giới hạn việc dở dang (WIP) giúp gì?', ['Làm nhiều việc cùng lúc hơn', 'Giảm tắc nghẽn, việc chảy đều hơn', 'Không cần họp'], [1]],
        ] }]],
    ],
  },
  {
    slug: 'phan-tich-du-lieu-voi-sql', title: 'Phân tích dữ liệu với SQL', category: 'Dữ liệu', level: 'Cơ bản', color: '#1d5fbf',
    summary: 'Viết truy vấn để trả lời câu hỏi kinh doanh: lọc, gộp, nối bảng và hàm cửa sổ trên PostgreSQL.', instructor: 'Lê Quang Huy',
    mode: 'PAID', price: 790000,
    outcomes: ['Viết SELECT, WHERE, GROUP BY thành thạo', 'Nối nhiều bảng đúng cách', 'Dùng hàm cửa sổ để xếp hạng và tính lũy kế', 'Đọc kế hoạch truy vấn cơ bản'],
    requirements: ['Biết dùng bảng tính'],
    sections: [
      ['Truy vấn cơ bản', [{ t: 'Dữ liệu dạng bảng và câu SELECT', k: 'VIDEO', preview: true }, { t: 'Lọc và sắp xếp', m: 7 }, { t: 'Gộp nhóm với GROUP BY', k: 'VIDEO' }]],
      ['Nâng cao', [{ t: 'Nối bảng với JOIN', m: 12 }, { t: 'Hàm cửa sổ', k: 'VIDEO' },
        { t: 'Bài kiểm tra', k: 'QUIZ', quiz: [
          ['Mệnh đề nào lọc kết quả sau khi gộp nhóm?', ['WHERE', 'HAVING', 'ORDER BY'], [1]],
          ['LEFT JOIN trả về gì?', ['Chỉ dòng khớp ở hai bảng', 'Mọi dòng bảng trái, kèm dòng khớp ở bảng phải', 'Mọi dòng bảng phải'], [1]],
        ] }]],
    ],
  },
  {
    slug: 'excel-cho-nguoi-di-lam', title: 'Excel cho người đi làm', category: 'Tin học văn phòng', level: 'Cơ bản', color: '#13795b',
    summary: 'Hàm hay dùng, bảng tổng hợp và biểu đồ để làm báo cáo nhanh và đúng.', instructor: 'Phạm Mai Anh',
    mode: 'FREE', price: 0,
    outcomes: ['Dùng XLOOKUP, SUMIFS, IF đúng chỗ', 'Làm bảng tổng hợp (PivotTable) trong vài phút', 'Vẽ biểu đồ dễ đọc'],
    requirements: ['Máy có Excel hoặc Google Sheets'],
    sections: [
      ['Hàm cần biết', [{ t: 'Tham chiếu ô và công thức', k: 'VIDEO', preview: true }, { t: 'XLOOKUP và SUMIFS', m: 10 }]],
      ['Báo cáo', [{ t: 'Bảng tổng hợp', k: 'VIDEO' }, { t: 'Biểu đồ dễ đọc', m: 6 },
        { t: 'Bài kiểm tra', k: 'QUIZ', quiz: [['Hàm nào tìm giá trị theo khóa ở bảng khác?', ['SUM', 'XLOOKUP', 'LEN'], [1]], ['Bảng tổng hợp dùng để làm gì?', ['Tóm tắt dữ liệu theo nhóm', 'Định dạng chữ', 'Bảo vệ file'], [0]]] }]],
    ],
  },
  {
    slug: 'thiet-ke-giao-dien-voi-figma', title: 'Thiết kế giao diện với Figma', category: 'Thiết kế', level: 'Cơ bản', color: '#c2410c',
    summary: 'Từ khung dây đến bản mẫu bấm được: lưới, kiểu chữ, thành phần và chế độ tự động bố cục.', instructor: 'Đỗ Khánh Linh',
    mode: 'PAID', price: 1190000,
    outcomes: ['Dựng khung dây và bản thiết kế hoàn chỉnh', 'Tạo thư viện thành phần dùng lại', 'Làm bản mẫu bấm được để thử với người dùng'],
    requirements: ['Tài khoản Figma miễn phí'],
    sections: [
      ['Nền tảng', [{ t: 'Giao diện Figma và khung', k: 'VIDEO', preview: true }, { t: 'Lưới và khoảng cách', m: 8 }]],
      ['Thực hành', [{ t: 'Thành phần và biến thể', k: 'VIDEO' }, { t: 'Tự động bố cục', k: 'VIDEO' },
        { t: 'Bài kiểm tra', k: 'QUIZ', quiz: [['Tự động bố cục (Auto layout) giúp gì?', ['Khung tự co giãn theo nội dung', 'Tự đổi màu', 'Tự xuất code'], [0]], ['Biến thể dùng để?', ['Gom các trạng thái của một thành phần', 'Đổi phông', 'Chia sẻ file'], [0]]] }]],
    ],
  },
  {
    slug: 'ky-nang-thuyet-trinh', title: 'Kỹ năng thuyết trình', category: 'Kỹ năng mềm', level: 'Cơ bản', color: '#7a5a00',
    summary: 'Chuẩn bị nội dung, dựng câu chuyện và nói tự tin trước đám đông hoặc trong cuộc họp trực tuyến.', instructor: 'Trần Thu Hoa',
    mode: 'PAID', price: 590000,
    outcomes: ['Xây dàn ý theo cấu trúc mở, thân, kết', 'Thiết kế slide ít chữ', 'Xử lý câu hỏi khó'],
    requirements: ['Không cần chuẩn bị gì'],
    sections: [
      ['Chuẩn bị', [{ t: 'Biết người nghe là ai', k: 'VIDEO', preview: true }, { t: 'Dàn ý một trang', m: 6 }]],
      ['Trình bày', [{ t: 'Giọng nói và ánh mắt', k: 'VIDEO' }, { t: 'Trả lời câu hỏi', m: 7 },
        { t: 'Bài kiểm tra', k: 'QUIZ', quiz: [['Mở đầu bài nói nên làm gì?', ['Đọc mục lục', 'Nêu vấn đề người nghe quan tâm', 'Xin lỗi vì chuẩn bị chưa kỹ'], [1]], ['Slide tốt thường?', ['Nhiều chữ', 'Một ý chính mỗi slide', 'Nhiều hiệu ứng'], [1]]] }]],
    ],
  },
  {
    slug: 'docker-va-kubernetes-co-ban', title: 'Docker và Kubernetes cơ bản', category: 'Lập trình', level: 'Trung cấp', color: '#0b57d0',
    summary: 'Đóng gói ứng dụng bằng Docker, chạy nhiều dịch vụ với Compose và triển khai lên Kubernetes.', instructor: 'Lê Quang Huy',
    mode: 'PAID', price: 1290000,
    outcomes: ['Viết Dockerfile nhỏ, an toàn', 'Chạy nhiều dịch vụ với Docker Compose', 'Hiểu Pod, Deployment, Service'],
    requirements: ['Dùng dòng lệnh Linux cơ bản'],
    sections: [
      ['Docker', [{ t: 'Image và container', k: 'VIDEO', preview: true }, { t: 'Dockerfile nhiều tầng', m: 10 }, { t: 'Docker Compose', k: 'VIDEO' }]],
      ['Kubernetes', [{ t: 'Pod, Deployment, Service', k: 'VIDEO' },
        { t: 'Bài kiểm tra', k: 'QUIZ', quiz: [['Dockerfile nhiều tầng giúp gì?', ['Image nhỏ hơn, không chứa công cụ build', 'Chạy nhanh gấp đôi', 'Không cần mạng'], [0]], ['Service trong Kubernetes làm gì?', ['Cấp địa chỉ ổn định để gọi tới các Pod', 'Lưu dữ liệu', 'Build image'], [0]]] }]],
    ],
  },
  {
    slug: 'quy-trinh-noi-bo-abc', title: 'Quy trình nội bộ cho nhân viên ABC', category: 'Nội bộ', level: 'Cơ bản', color: '#9a3412',
    summary: 'Khóa riêng cho nhân viên Công ty ABC: quy trình phê duyệt, chế độ, công cụ làm việc.', instructor: 'Phòng Nhân sự ABC',
    mode: 'PRIVATE', price: 0,
    outcomes: ['Nắm quy trình phê duyệt chứng từ', 'Biết chế độ và quyền lợi', 'Dùng đúng công cụ làm việc'],
    requirements: ['Là nhân viên Công ty ABC'],
    sections: [['Làm quen', [{ t: 'Chào mừng đến ABC', k: 'VIDEO' }, { t: 'Quy trình phê duyệt chứng từ', m: 12 }, { t: 'Công cụ làm việc hằng ngày', k: 'VIDEO' },
      { t: 'Kiểm tra hiểu biết', k: 'QUIZ', quiz: [['Chứng từ trên 20 triệu cần ai duyệt?', ['Trưởng phòng', 'Giám đốc tài chính', 'Không cần duyệt'], [1]]] }]]],
  },
];

async function main() {
  // Nhật ký kiểm toán có trigger chặn xóa: dữ liệu mẫu tắt tạm (cần quyền chủ bảng)
  await prisma.$executeRawUnsafe(`ALTER TABLE "AuditLog" DISABLE TRIGGER USER`);
  await prisma.$executeRawUnsafe(`TRUNCATE "Bundle","BundleCourse","CartItem","BankTransaction","ProcessedEvent","OutboxEvent","AuditLog","OutgoingEmail","LessonProgress","Enrollment","LessonNote","Discussion",
    "Attempt","Certificate","Question","Quiz","CourseVersion","MediaAsset","Invoice","MockGatewayTxn","ReconciliationRun","DataRequest",
    "ActivationCode","ProjectMember","ProjectCourse","Project","Payment","OrderItem","Order","Coupon","Lesson","Section","Course",
    "Session","User","Organization" CASCADE`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "AuditLog" ENABLE TRIGGER USER`);

  const platform = await prisma.organization.create({ data: { id: newId(), name: 'Học Viện LMS', isPlatform: true } });
  const abc = await prisma.organization.create({ data: { id: newId(), name: 'Công ty Cổ phần ABC' } });
  const pw = await hash(PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const mkUser = (email: string, fullName: string, role: any, orgId: string | null = null, createdAt = ago(30)) =>
    prisma.user.create({ data: { id: newId(), email, fullName, role, orgId, passwordHash: pw, emailVerifiedAt: createdAt, createdAt } });

  const admin = await mkUser('admin@demo.vn', 'Quản trị viên', 'ADMIN', platform.id);
  const accountant = await mkUser('ketoan@demo.vn', 'Kế toán Lan', 'ACCOUNTANT', platform.id);
  const instructor = await mkUser('giangvien@demo.vn', 'Nguyễn Hoàng Minh', 'INSTRUCTOR', platform.id);
  const ha = await mkUser('hocvien@demo.vn', 'Trần Thu Hà', 'LEARNER');
  await mkUser('quanly@abc.vn', 'Phạm Quốc Bảo', 'ORG_MANAGER', abc.id);

  const media = await sampleMedia(platform.id);
  let vi = 0;
  const course: Record<string, any> = {};
  for (const c of COURSES) {
    const row = await prisma.course.create({
      data: {
        id: newId(), orgId: platform.id, slug: c.slug, title: c.title, summary: c.summary, instructor: c.instructor, level: c.level, category: c.category,
        description: `${c.summary}\n\nKhóa học gồm video bài giảng, bài đọc và bài kiểm tra. Học theo tiến độ của bạn, xem lại bao nhiêu lần cũng được trong thời hạn học, nhận chứng chỉ khi hoàn thành.`,
        ownerId: instructor.id, coverColor: c.color, accessMode: c.mode, priceVnd: BigInt(c.price), outcomes: c.outcomes, requirements: c.requirements, createdAt: ago(60 - vi),
      },
    });
    for (const [si, [stitle, lessons]] of c.sections.entries()) {
      const sec = await prisma.section.create({ data: { id: newId(), courseId: row.id, title: stitle, position: si } });
      for (const [li, l] of lessons.entries()) {
        const kind = l.k ?? 'TEXT';
        await prisma.lesson.create({
          data: {
            id: newId(), sectionId: sec.id, title: l.t, kind, position: li, isPreview: !!l.preview,
            durationSec: kind === 'QUIZ' ? (l.quiz!.length * 60) : (l.m ?? 0) * 60, body: l.body ?? (kind === 'QUIZ' ? '' : text(l.t)),
            mediaAssetId: kind === 'VIDEO' ? media[vi++ % 2] : null,
            ...(kind === 'QUIZ' ? {
              quiz: { create: { id: newId(), passPercent: 70, timeLimitSec: 600, maxAttempts: 3, questions: { create: l.quiz!.map(([text, opts, correct, explanation], qi) => ({
                id: newId(), kind: correct.length > 1 ? 'MULTIPLE' : 'SINGLE', text, position: qi, explanation: explanation ?? '',
                options: opts.map((o, oi) => ({ id: `o${oi + 1}`, text: o })), correct: correct.map((x) => `o${x + 1}`),
              })) } } },
            } : {}),
          },
        });
      }
    }
    course[c.slug] = row;
  }
  // Chuyển mã video mẫu bằng đúng đường của worker (bỏ qua nếu đã có), rồi gắn vào bài và xuất bản
  for (const id of media) await processMedia(prisma as any, id);
  for (const id of media) {
    const a = await prisma.mediaAsset.findUniqueOrThrow({ where: { id } });
    await prisma.lesson.updateMany({ where: { mediaAssetId: id }, data: { mediaKey: a.hlsKey, durationSec: a.durationSec } });
  }
  for (const c of Object.values(course)) await prisma.$transaction((tx) => publishCourse(tx, c.id, instructor.id));
  // Một bản nháp đang sửa: thêm bài mới cho NestJS nhưng chưa xuất bản lại, để thấy phiên bản hoạt động
  const nestSec = await prisma.section.findFirstOrThrow({ where: { courseId: course['lap-trinh-nestjs-thuc-chien'].id }, orderBy: { position: 'desc' } });
  await prisma.lesson.create({ data: { id: newId(), sectionId: nestSec.id, title: 'Giám sát và ghi log (bản nháp)', kind: 'TEXT', position: 9, durationSec: 480, body: text('Giám sát và ghi log') } });
  await prisma.course.update({ where: { id: course['lap-trinh-nestjs-thuc-chien'].id }, data: { hasDraftChanges: true } });

  await prisma.coupon.createMany({ data: [
    { id: newId(), code: 'GIAM20', percentOff: 20, maxRedemptions: 100 },
    { id: newId(), code: 'TANG100', percentOff: 100, maxRedemptions: 20 },
    { id: newId(), code: 'BOT100K', percentOff: 0, amountOffVnd: 100000n, minOrderVnd: 500000n, maxRedemptions: 50, note: 'Giảm 100.000 đ cho đơn từ 500.000 đ' },
  ] });

  const versionLessons = async (slug: string) => {
    const c = await prisma.course.findUniqueOrThrow({ where: { slug } });
    const v: any = (await prisma.courseVersion.findUniqueOrThrow({ where: { id: c.publishedVersionId! } })).content;
    return v.sections.flatMap((s: any) => s.lessons) as { id: string; kind: string }[];
  };
  const complete = (userId: string, ids: string[], when = ago(2)) =>
    prisma.lessonProgress.createMany({ data: ids.map((lessonId) => ({ userId, lessonId, completedAt: when, updatedAt: when })), skipDuplicates: true });

  // Người học mẫu Hà: xong khóa an toàn thông tin (có chứng chỉ), đang học NestJS
  const enr = (userId: string, slug: string, source: any, sourceRef: string, orgId = platform.id, expiresAt: Date | null = null, createdAt = ago(10)) =>
    prisma.enrollment.create({ data: { id: newId(), orgId, userId, courseId: course[slug].id, source, sourceRef, expiresAt, createdAt } });
  await enr(ha.id, 'nhap-mon-an-toan-thong-tin', 'FREE', 'self');
  await complete(ha.id, (await versionLessons('nhap-mon-an-toan-thong-tin')).map((l) => l.id), ago(3));
  await issueCertificate(prisma as any, ha.id, course['nhap-mon-an-toan-thong-tin'].id);
  const paidOrder = await prisma.order.create({
    data: {
      id: newId(), orgId: platform.id, code: 'LMS261215000101', userId: ha.id, status: 'PAID', method: 'VNPAY',
      subtotalVnd: 990000n, totalVnd: 990000n, paidAt: ago(4), createdAt: ago(4),
      items: { create: [{ id: newId(), courseId: course['lap-trinh-nestjs-thuc-chien'].id, titleSnapshot: 'Lập trình NestJS thực chiến', priceVnd: 990000n }] },
    },
  });
  await prisma.payment.create({ data: { id: newId(), orderId: paidOrder.id, method: 'VNPAY', providerTxnNo: '14123456', amountVnd: 990000n } });
  await prisma.mockGatewayTxn.create({ data: { txnRef: paidOrder.code, transactionNo: '14123456', amountVnd: 990000n, status: '00', payDate: ago(4) } });
  await issueInvoice(prisma as any, paidOrder.id);
  await enr(ha.id, 'lap-trinh-nestjs-thuc-chien', 'PURCHASE', paidOrder.code);
  const nestLessons = await versionLessons('lap-trinh-nestjs-thuc-chien');
  await complete(ha.id, nestLessons.slice(0, 3).map((l) => l.id));
  await prisma.lessonProgress.update({ where: { userId_lessonId: { userId: ha.id, lessonId: nestLessons[2].id } }, data: { updatedAt: ago(0.1) } });
  await prisma.lessonNote.create({ data: { id: newId(), userId: ha.id, lessonId: nestLessons[0].id, positionSec: 12, body: 'Module nào dùng service của module khác thì phải import module đó và service phải được export.' } });

  // Khách lẻ khác: nhiều đơn để có số liệu doanh thu và đối soát
  const buyers = [['le.minh.khang@gmail.com', 'Lê Minh Khang'], ['nguyen.thao@gmail.com', 'Nguyễn Phương Thảo'], ['tran.duc.anh@gmail.com', 'Trần Đức Anh'],
    ['vu.hai.yen@gmail.com', 'Vũ Hải Yến'], ['hoang.long@gmail.com', 'Hoàng Bảo Long'], ['pham.linh@gmail.com', 'Phạm Khánh Linh'], ['bui.tuan@gmail.com', 'Bùi Minh Tuấn']];
  const paidSlugs = ['lap-trinh-nestjs-thuc-chien', 'quan-tri-du-an-agile', 'phan-tich-du-lieu-voi-sql', 'thiet-ke-giao-dien-voi-figma', 'ky-nang-thuyet-trinh', 'docker-va-kubernetes-co-ban'];
  let seq = 200;
  const buyerUsers = [];
  for (const [bi, [email, name]] of buyers.entries()) {
    const u = await mkUser(email, name, 'LEARNER', null, ago(25 - bi));
    buyerUsers.push(u);
    for (let k = 0; k < 2; k++) {
      const slug = paidSlugs[(bi + k * 3) % paidSlugs.length];
      const c = course[slug];
      const when = ago(1 + ((bi * 3 + k * 7) % 27));
      const code = `LMS2612${String(10 + (seq % 19)).padStart(2, '0')}${String(seq++).padStart(6, '0')}`;
      const o = await prisma.order.create({ data: {
        id: newId(), orgId: platform.id, code, userId: u.id, status: 'PAID', method: k ? 'BANK_TRANSFER' : 'VNPAY',
        subtotalVnd: c.priceVnd, totalVnd: c.priceVnd, paidAt: when, createdAt: when, confirmedById: k ? accountant.id : null,
        items: { create: [{ id: newId(), courseId: c.id, titleSnapshot: c.title, priceVnd: c.priceVnd }] },
      } });
      await prisma.payment.create({ data: { id: newId(), orderId: o.id, method: o.method, providerTxnNo: `${k ? 'CK' : '14'}${seq}`, amountVnd: o.totalVnd } });
      if (!k) await prisma.mockGatewayTxn.create({ data: { txnRef: code, transactionNo: `14${seq}`, amountVnd: o.totalVnd, status: '00', payDate: when } });
      await issueInvoice(prisma as any, o.id);
      await enr(u.id, slug, 'PURCHASE', code, platform.id, null, when);
      const ls = await versionLessons(slug);
      await complete(u.id, ls.slice(0, (bi + k) % ls.length).map((l) => l.id), when);
    }
  }
  // Đơn chuyển khoản đang chờ kế toán xác nhận
  await prisma.order.create({ data: {
    id: newId(), orgId: platform.id, code: 'LMS261218000207', userId: buyerUsers[0].id, status: 'PENDING', method: 'BANK_TRANSFER',
    subtotalVnd: 1490000n, totalVnd: 1490000n, createdAt: new Date(Date.now() - 3 * 3600_000), expiresAt: new Date(Date.now() + 2.8 * DAY),
    buyerCompany: 'Công ty TNHH Khang Minh', buyerTaxCode: '0312345678',
    items: { create: [{ id: newId(), courseId: course['quan-tri-du-an-agile'].id, titleSnapshot: 'Quản trị dự án Agile', priceVnd: 1490000n }] },
  } });
  // Một giao dịch VNPay "trừ tiền nhưng chưa ghi nhận" để đối soát có chỗ lệch
  const yesterday = new Date(Date.now() - DAY);
  const lost = await prisma.order.create({ data: {
    id: newId(), orgId: platform.id, code: 'LMS261218000311', userId: buyerUsers[2].id, status: 'EXPIRED', method: 'VNPAY',
    subtotalVnd: 790000n, totalVnd: 790000n, createdAt: yesterday, expiresAt: new Date(yesterday.getTime() + 15 * 60_000),
    items: { create: [{ id: newId(), courseId: course['phan-tich-du-lieu-voi-sql'].id, titleSnapshot: 'Phân tích dữ liệu với SQL', priceVnd: 790000n }] },
  } });
  await prisma.mockGatewayTxn.create({ data: { txnRef: lost.code, transactionNo: '14998877', amountVnd: 790000n, status: '00', payDate: yesterday } });

  // Đơn mẫu chỉ có một dòng: tiền thu của dòng bằng tổng đơn
  await prisma.$executeRaw`UPDATE "OrderItem" i SET "listPriceVnd" = i."priceVnd", "discountVnd" = o."discountVnd", "netVnd" = o."totalVnd" FROM "Order" o WHERE o.id = i."orderId"`;
  // Combo mẫu: hai khóa lập trình bán chung giá thấp hơn mua lẻ
  await prisma.bundle.create({ data: {
    id: newId(), orgId: platform.id, slug: 'combo-lap-trinh-backend', title: 'Combo lập trình backend', published: true, priceVnd: 1690000n,
    summary: 'NestJS và Docker, Kubernetes: từ viết API tới đóng gói và chạy trên cụm máy.',
    courses: { create: [{ courseId: course['lap-trinh-nestjs-thuc-chien'].id, position: 0 }, { courseId: course['docker-va-kubernetes-co-ban'].id, position: 1 }] },
  } });

  // Hỏi đáp mẫu
  const q1 = await prisma.discussion.create({ data: { id: newId(), courseId: course['lap-trinh-nestjs-thuc-chien'].id, lessonId: nestLessons[0].id, userId: buyerUsers[1].id, authorName: buyers[1][1], body: 'Khi nào nên tách một module mới thay vì để chung? Em đang để hết vào AppModule.', createdAt: ago(2) } });
  await prisma.discussion.create({ data: { id: newId(), courseId: q1.courseId, lessonId: q1.lessonId, userId: instructor.id, authorName: instructor.fullName, isStaff: true, parentId: q1.id, body: 'Tách khi một nhóm tính năng có dữ liệu riêng và có thể đổi độc lập, ví dụ thanh toán hay ghi danh. Bài 5 có ví dụ cụ thể.', createdAt: ago(1.5) } });
  await prisma.discussion.create({ data: { id: newId(), courseId: q1.courseId, lessonId: nestLessons[2].id, userId: ha.id, authorName: ha.fullName, body: 'Prisma 7 có cần chạy prisma generate sau mỗi lần migrate không ạ?', createdAt: ago(0.3) } });

  // Dự án B2B của Công ty ABC
  const project = await prisma.project.create({ data: {
    id: newId(), orgId: abc.id, name: 'Đào tạo nhân viên ABC 2027', contractNo: 'HĐ-2026/ABC-117', seats: 50,
    startsAt: ago(10), endsAt: new Date(Date.now() + 180 * DAY), contractPaid: true, note: 'Thanh toán một lần theo hợp đồng, đã nhận tiền ngày 10/12.',
    courses: { create: [{ courseId: course['quan-tri-du-an-agile'].id }, { courseId: course['quy-trinh-noi-bo-abc'].id }] },
  } });
  const staff = [['nguyen.van.an@abc.vn', 'Nguyễn Văn An'], ['tran.thi.binh@abc.vn', 'Trần Thị Bình'], ['le.hoang.cuong@abc.vn', 'Lê Hoàng Cường'],
    ['pham.thu.dung@abc.vn', 'Phạm Thu Dung'], ['vo.minh.em@abc.vn', 'Võ Minh Em'], ['do.thanh.giang@abc.vn', 'Đỗ Thanh Giang']];
  const agileL = (await versionLessons('quan-tri-du-an-agile')).map((l) => l.id);
  const internalL = (await versionLessons('quy-trinh-noi-bo-abc')).map((l) => l.id);
  const done = [[6, 4], [4, 4], [2, 2], [0, 1], [6, 2], [0, 0]];
  for (const [i, [email, name]] of staff.entries()) {
    const u = await mkUser(email, name, 'LEARNER', abc.id);
    await prisma.projectMember.create({ data: { id: newId(), projectId: project.id, email, fullName: name, userId: u.id, status: 'ACTIVE', joinedVia: i < 4 ? 'excel' : 'code', activatedAt: ago(9 - i) } });
    for (const slug of ['quan-tri-du-an-agile', 'quy-trinh-noi-bo-abc']) await enr(u.id, slug, i < 4 ? 'PROJECT' : 'ACTIVATION_CODE', project.id, abc.id, project.endsAt);
    await complete(u.id, agileL.slice(0, done[i][0]));
    await complete(u.id, internalL.slice(0, done[i][1]));
    if (done[i][0] === agileL.length && done[i][1] === internalL.length) {
      for (const slug of ['quan-tri-du-an-agile', 'quy-trinh-noi-bo-abc']) await issueCertificate(prisma as any, u.id, course[slug].id);
    }
  }
  await prisma.projectMember.create({ data: { id: newId(), projectId: project.id, email: 'ngo.bao.han@abc.vn', status: 'INVITED', joinedVia: 'invite', inviteTokenHash: sha256('demo-invite-token') } });
  const demoCodes = ['ABCD-EFGH-JKLM-2027', 'ABCD-EFGH-JKLM-2028', 'ABCD-EFGH-JKLM-2029'];
  for (const c of demoCodes) await prisma.activationCode.create({ data: { id: newId(), projectId: project.id, codeHash: sha256(normalizeCode(c)), hint: c.slice(-4) } });
  for (const hint of ['7QX4', 'M2PK']) await prisma.activationCode.create({ data: { id: newId(), projectId: project.id, codeHash: sha256(hint + newId()), hint, usedAt: ago(5) } });

  await prisma.auditLog.create({ data: { id: newId(), actorId: admin.id, actorEmail: admin.email, action: 'project.create', entity: 'Project', entityId: project.id, data: { name: project.name }, createdAt: ago(10) } });
  await prisma.outgoingEmail.deleteMany({}); // email sinh trong lúc tạo dữ liệu mẫu không cần hiện

  console.log('Đã tạo dữ liệu mẫu.');
  console.log(`Mật khẩu chung: ${PASSWORD}`);
  console.log('Mã kích hoạt thử:', demoCodes.join(', '));
  console.log('Lời mời thử: /invite/demo-invite-token (cho ngo.bao.han@abc.vn)');
}

main().finally(() => prisma.$disconnect());
