/**
 * Dữ liệu mẫu cho bản demo. Chạy lại an toàn: xóa sạch rồi tạo mới.
 * Tài khoản mẫu đều dùng mật khẩu Demo@1234.
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { newId, normalizeCode, sha256 } from '../src/common/ids.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const PASSWORD = 'Demo@1234';
const DAY = 86400_000;

/** Tạo video mẫu và đóng gói HLS mã hóa AES-128 bằng ffmpeg (nếu máy có ffmpeg). */
function makeHls(name: string, source: string): string | null {
  const dir = resolve(process.env.STORAGE_DIR ?? './storage', 'media', name);
  if (existsSync(join(dir, 'index.m3u8'))) return `media/${name}`;
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    console.warn('Không có ffmpeg: bài video sẽ không có video mẫu');
    return null;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'enc.key'), randomBytes(16));
  writeFileSync(join(dir, 'enc.keyinfo'), `enc.key\n${join(dir, 'enc.key')}\n${randomBytes(16).toString('hex')}\n`);
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `${source}=size=960x540:rate=25:duration=40`,
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=40',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_key_info_file', join(dir, 'enc.keyinfo'),
    '-hls_segment_filename', join(dir, 'seg_%03d.ts'), join(dir, 'index.m3u8'),
  ]);
  return `media/${name}`;
}

type L = { title: string; kind: 'VIDEO' | 'TEXT'; min: number; body?: string; preview?: boolean };
type S = { title: string; lessons: L[] };

async function main() {
  // Xóa theo thứ tự phụ thuộc
  await prisma.$executeRawUnsafe(`TRUNCATE "ProcessedEvent","OutboxEvent","AuditLog","OutgoingEmail","LessonProgress","Enrollment",
    "ActivationCode","ProjectMember","ProjectCourse","Project","Payment","OrderItem","Order","Coupon","Lesson","Section","Course",
    "Session","User","Organization" CASCADE`);

  const media1 = makeHls('demo-1', 'testsrc2');
  const media2 = makeHls('demo-2', 'smptehdbars');

  const platform = await prisma.organization.create({ data: { id: newId(), name: 'Nền tảng LMS', isPlatform: true } });
  const abc = await prisma.organization.create({ data: { id: newId(), name: 'Công ty Cổ phần ABC' } });
  const pw = await hash(PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 });

  const mkUser = (email: string, fullName: string, role: any, orgId: string | null = null) =>
    prisma.user.create({ data: { id: newId(), email, fullName, role, orgId, passwordHash: pw } });

  const admin = await mkUser('admin@demo.vn', 'Quản trị viên', 'ADMIN', platform.id);
  await mkUser('ketoan@demo.vn', 'Kế toán Lan', 'ACCOUNTANT', platform.id);
  await mkUser('giangvien@demo.vn', 'Giảng viên Minh', 'INSTRUCTOR', platform.id);
  const learner = await mkUser('hocvien@demo.vn', 'Trần Thu Hà', 'LEARNER');
  await mkUser('quanly@abc.vn', 'Phạm Quốc Bảo (ABC)', 'ORG_MANAGER', abc.id);

  const text = (t: string) =>
    `${t}\n\nĐây là nội dung bài học mẫu cho bản demo. Trong bản thật, giảng viên soạn nội dung trong back-office: văn bản, hình ảnh, tài liệu đính kèm và video.\n\nMục tiêu bài:\n• Hiểu khái niệm chính của bài\n• Làm được bài tập cuối bài\n• Biết áp dụng vào công việc`;

  const mkCourse = async (c: {
    slug: string; title: string; summary: string; instructor: string; level: string; color: string;
    mode: 'FREE' | 'PAID' | 'PRIVATE'; price: number; sections: S[];
  }) => {
    const course = await prisma.course.create({
      data: {
        id: newId(), orgId: platform.id, slug: c.slug, title: c.title, summary: c.summary, instructor: c.instructor, level: c.level,
        description: `${c.summary}\n\nKhóa học gồm video bài giảng, bài đọc và bài tập. Học theo tiến độ của bạn, xem lại bao nhiêu lần cũng được trong thời hạn học.`,
        coverColor: c.color, accessMode: c.mode, priceVnd: BigInt(c.price), status: 'PUBLISHED',
      },
    });
    let vi = 0;
    for (const [si, s] of c.sections.entries()) {
      const sec = await prisma.section.create({ data: { id: newId(), courseId: course.id, title: s.title, position: si } });
      for (const [li, l] of s.lessons.entries()) {
        await prisma.lesson.create({
          data: {
            id: newId(), sectionId: sec.id, title: l.title, kind: l.kind, position: li, durationSec: l.min * 60, isPreview: !!l.preview,
            body: l.body ?? text(l.title), mediaKey: l.kind === 'VIDEO' ? (vi++ % 2 ? media2 : media1) : null,
          },
        });
      }
    }
    return course;
  };

  const free = await mkCourse({
    slug: 'nhap-mon-an-toan-thong-tin', title: 'Nhập môn an toàn thông tin', level: 'Cơ bản', color: '#0f766e',
    summary: 'Những thói quen an toàn cần có khi làm việc với email, mật khẩu và dữ liệu khách hàng.',
    instructor: 'Giảng viên Minh', mode: 'FREE', price: 0,
    sections: [
      { title: 'Nhận diện rủi ro', lessons: [
        { title: 'Vì sao an toàn thông tin là việc của mọi người', kind: 'VIDEO', min: 6, preview: true },
        { title: 'Nhận diện email lừa đảo', kind: 'TEXT', min: 8 },
      ] },
      { title: 'Thói quen an toàn', lessons: [
        { title: 'Mật khẩu và xác thực hai lớp', kind: 'VIDEO', min: 7 },
        { title: 'Xử lý dữ liệu cá nhân theo luật', kind: 'TEXT', min: 10 },
      ] },
    ],
  });

  const nest = await mkCourse({
    slug: 'lap-trinh-nestjs-thuc-chien', title: 'Lập trình NestJS thực chiến', level: 'Trung cấp', color: '#b91c1c',
    summary: 'Xây API NestJS có kiểm thử, phân quyền, hàng đợi và thanh toán, từ con số không đến chạy thật.',
    instructor: 'Giảng viên Minh', mode: 'PAID', price: 990000,
    sections: [
      { title: 'Nền tảng', lessons: [
        { title: 'Cấu trúc module và dependency injection', kind: 'VIDEO', min: 12, preview: true },
        { title: 'Kiểm tra dữ liệu với ValidationPipe', kind: 'TEXT', min: 9 },
        { title: 'Prisma và PostgreSQL', kind: 'VIDEO', min: 15 },
      ] },
      { title: 'Sản xuất', lessons: [
        { title: 'Phiên đăng nhập và phân quyền', kind: 'VIDEO', min: 14 },
        { title: 'Hàng đợi BullMQ và outbox', kind: 'VIDEO', min: 16 },
        { title: 'Tích hợp cổng VNPay', kind: 'TEXT', min: 11 },
      ] },
    ],
  });

  const agile = await mkCourse({
    slug: 'quan-tri-du-an-agile', title: 'Quản trị dự án Agile', level: 'Cơ bản', color: '#7c3aed',
    summary: 'Scrum và Kanban cho đội dự án: lập kế hoạch sprint, ước lượng, họp hằng ngày và cải tiến liên tục.',
    instructor: 'Chuyên gia Hoa', mode: 'PAID', price: 1490000,
    sections: [
      { title: 'Tư duy Agile', lessons: [
        { title: 'Agile khác gì cách làm truyền thống', kind: 'VIDEO', min: 10, preview: true },
        { title: 'Vai trò trong Scrum', kind: 'TEXT', min: 8 },
      ] },
      { title: 'Thực hành', lessons: [
        { title: 'Lập kế hoạch sprint', kind: 'VIDEO', min: 13 },
        { title: 'Bảng Kanban và giới hạn việc dở dang', kind: 'TEXT', min: 9 },
        { title: 'Họp cải tiến hiệu quả', kind: 'VIDEO', min: 11 },
      ] },
    ],
  });

  const internal = await mkCourse({
    slug: 'quy-trinh-noi-bo-abc', title: 'Quy trình nội bộ cho nhân viên ABC', level: 'Cơ bản', color: '#c2410c',
    summary: 'Khóa riêng cho nhân viên Công ty ABC: quy trình phê duyệt, chế độ, công cụ làm việc.',
    instructor: 'Phòng Nhân sự ABC', mode: 'PRIVATE', price: 0,
    sections: [
      { title: 'Làm quen', lessons: [
        { title: 'Chào mừng đến ABC', kind: 'VIDEO', min: 5 },
        { title: 'Quy trình phê duyệt chứng từ', kind: 'TEXT', min: 12 },
        { title: 'Công cụ làm việc hằng ngày', kind: 'VIDEO', min: 8 },
      ] },
    ],
  });

  await prisma.coupon.createMany({
    data: [
      { id: newId(), code: 'GIAM20', percentOff: 20, maxRedemptions: 100 },
      { id: newId(), code: 'TANG100', percentOff: 100, maxRedemptions: 20 },
    ],
  });

  // Học viên mẫu: đã học khóa miễn phí, đã mua NestJS qua VNPay
  await prisma.enrollment.create({ data: { id: newId(), orgId: platform.id, userId: learner.id, courseId: free.id, source: 'FREE', sourceRef: 'self' } });
  const paidOrder = await prisma.order.create({
    data: {
      id: newId(), orgId: platform.id, code: 'LMS261215000101', userId: learner.id, status: 'PAID', method: 'VNPAY',
      subtotalVnd: 990000n, totalVnd: 990000n, paidAt: new Date(Date.now() - 4 * DAY), createdAt: new Date(Date.now() - 4 * DAY),
      items: { create: [{ id: newId(), courseId: nest.id, titleSnapshot: nest.title, priceVnd: 990000n }] },
    },
  });
  await prisma.payment.create({ data: { id: newId(), orderId: paidOrder.id, method: 'VNPAY', providerTxnNo: '14123456', amountVnd: 990000n } });
  await prisma.enrollment.create({ data: { id: newId(), orgId: platform.id, userId: learner.id, courseId: nest.id, source: 'PURCHASE', sourceRef: paidOrder.code } });

  // Một khách chờ kế toán xác nhận chuyển khoản
  const buyer = await mkUser('khachle@demo.vn', 'Lê Minh Khang', 'LEARNER');
  await prisma.order.create({
    data: {
      id: newId(), orgId: platform.id, code: 'LMS261218000207', userId: buyer.id, status: 'PENDING', method: 'BANK_TRANSFER',
      subtotalVnd: 1490000n, totalVnd: 1490000n, createdAt: new Date(Date.now() - 3 * 3600_000),
      items: { create: [{ id: newId(), courseId: agile.id, titleSnapshot: agile.title, priceVnd: 1490000n }] },
    },
  });

  // Dự án B2B của Công ty ABC
  const project = await prisma.project.create({
    data: {
      id: newId(), orgId: abc.id, name: 'Đào tạo nhân viên ABC 2027', contractNo: 'HĐ-2026/ABC-117', seats: 50,
      startsAt: new Date(Date.now() - 10 * DAY), endsAt: new Date(Date.now() + 180 * DAY), contractPaid: true,
      note: 'Thanh toán một lần theo hợp đồng, đã nhận tiền ngày 10/12.',
      courses: { create: [{ courseId: agile.id }, { courseId: internal.id }] },
    },
  });
  const staff = [
    ['nguyen.van.an@abc.vn', 'Nguyễn Văn An'], ['tran.thi.binh@abc.vn', 'Trần Thị Bình'], ['le.hoang.cuong@abc.vn', 'Lê Hoàng Cường'],
    ['pham.thu.dung@abc.vn', 'Phạm Thu Dung'], ['vo.minh.em@abc.vn', 'Võ Minh Em'], ['do.thanh.giang@abc.vn', 'Đỗ Thanh Giang'],
  ];
  const lessonsOf = async (courseId: string) =>
    (await prisma.lesson.findMany({ where: { section: { courseId } }, orderBy: [{ section: { position: 'asc' } }, { position: 'asc' }] })).map((l) => l.id);
  const agileLessons = await lessonsOf(agile.id);
  const internalLessons = await lessonsOf(internal.id);
  const done = [[5, 3], [3, 3], [1, 2], [0, 1], [5, 1], [0, 0]];
  for (const [i, [email, name]] of staff.entries()) {
    const u = await mkUser(email, name, 'LEARNER', abc.id);
    await prisma.projectMember.create({
      data: { id: newId(), projectId: project.id, email, fullName: name, userId: u.id, status: 'ACTIVE', joinedVia: i < 4 ? 'excel' : 'code', activatedAt: new Date(Date.now() - (9 - i) * DAY) },
    });
    for (const cid of [agile.id, internal.id]) {
      await prisma.enrollment.create({ data: { id: newId(), orgId: abc.id, userId: u.id, courseId: cid, source: i < 4 ? 'PROJECT' : 'ACTIVATION_CODE', sourceRef: project.id, expiresAt: project.endsAt } });
    }
    for (const lid of agileLessons.slice(0, done[i][0])) await prisma.lessonProgress.create({ data: { userId: u.id, lessonId: lid, completedAt: new Date() } });
    for (const lid of internalLessons.slice(0, done[i][1])) await prisma.lessonProgress.create({ data: { userId: u.id, lessonId: lid, completedAt: new Date() } });
  }
  await prisma.projectMember.create({ data: { id: newId(), projectId: project.id, email: 'ngo.bao.han@abc.vn', status: 'INVITED', joinedVia: 'invite', inviteTokenHash: sha256('demo-invite-token') } });

  // Mã kích hoạt mẫu (bản rõ in ra để thử; DB chỉ lưu băm)
  const demoCodes = ['ABCD-EFGH-JKLM-2027', 'ABCD-EFGH-JKLM-2028', 'ABCD-EFGH-JKLM-2029'];
  for (const c of demoCodes) await prisma.activationCode.create({ data: { id: newId(), projectId: project.id, codeHash: sha256(normalizeCode(c)), hint: c.slice(-4) } });
  // Hai mã đã dùng bởi nhân viên đăng ký bằng mã
  for (const hint of ['7QX4', 'M2PK']) await prisma.activationCode.create({ data: { id: newId(), projectId: project.id, codeHash: sha256(hint + newId()), hint, usedAt: new Date(Date.now() - 5 * DAY) } });

  await prisma.auditLog.create({ data: { id: newId(), actorId: admin.id, actorEmail: admin.email, action: 'project.create', entity: 'Project', entityId: project.id, data: { name: project.name } } });

  console.log('Đã tạo dữ liệu mẫu.');
  console.log(`Mật khẩu chung: ${PASSWORD}`);
  console.log('Mã kích hoạt thử:', demoCodes.join(', '));
  console.log('Lời mời thử: /invite/demo-invite-token (cho ngo.bao.han@abc.vn)');
}

main().finally(() => prisma.$disconnect());
